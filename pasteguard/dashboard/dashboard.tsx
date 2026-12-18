// Derived from PasteGuard 0.9.11 src/routes/dashboard.tsx (Apache-2.0).
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { basicAuth } from "hono/basic-auth";
import { buildCss } from "hono-tailwind";
import { z } from "zod";
import { type Config, getConfig } from "../config";
import { comparisonKey, getComparisonById } from "../compare-store";
import { getLogger, type RequestLog } from "../logging/logger";
import DashboardPage from "../views/dashboard/page";

const LogsQuerySchema = z.object({
	limit: z.coerce.number().min(1).max(1000).default(100),
	offset: z.coerce.number().min(0).default(0),
});

const SummaryQuerySchema = z.object({
	window: z.coerce.number().int().min(0).max(31_536_000).default(3600),
});

const SUMMARY_SAMPLE_LIMIT = 1000;
const PREVIEW_TRUNCATION_THRESHOLD = 19_900;
const BUCKET_CANDIDATES_SECONDS = [10, 30, 60, 300, 900, 1800, 3600, 21_600, 43_200, 86_400];

interface WindowBucket {
	start: string;
	requests: number;
	masked: number;
	placeholders: number;
}

function parseCommaList(value: string | null | undefined): string[] {
	if (!value) return [];
	return value
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean);
}

function countPlaceholders(content: string | null | undefined): Record<string, number> {
	const counts: Record<string, number> = {};
	if (!content) return counts;
	for (const match of content.matchAll(/\[\[([A-Z0-9_]+?)_\d+\]\]/g)) {
		const type = match[1];
		counts[type] = (counts[type] ?? 0) + 1;
	}
	return counts;
}

function chooseBucketSeconds(spanSeconds: number): number {
	for (const candidate of BUCKET_CANDIDATES_SECONDS) {
		if (spanSeconds / candidate <= 48) return candidate;
	}
	return 86_400 * Math.ceil(spanSeconds / 48 / 86_400);
}

function sumCounts(target: Record<string, number>, source: Record<string, number>): void {
	for (const [key, value] of Object.entries(source)) {
		target[key] = (target[key] ?? 0) + value;
	}
}

async function buildWindowSummary(
	logs: RequestLog[],
	windowSeconds: number,
	sampleCapped: boolean,
): Promise<Record<string, unknown>> {
	const now = Date.now();
	const timestamps = logs
		.map((log) => new Date(log.timestamp).getTime())
		.filter((timestamp) => Number.isFinite(timestamp));
	const earliest = timestamps.length > 0 ? Math.min(...timestamps) : now - 3_600_000;

	const since = windowSeconds > 0 ? now - windowSeconds * 1000 : 0;
	const boundedEarliest = Math.max(earliest, now - 60 * 86_400 * 1000);
	const start = windowSeconds > 0 ? since : boundedEarliest;
	const spanSeconds = Math.max(1, (now - start) / 1000);
	const bucketSeconds = chooseBucketSeconds(spanSeconds);
	const bucketMs = bucketSeconds * 1000;
	const bucketCount = Math.min(60, Math.max(1, Math.ceil((now - start) / bucketMs)));
	const buckets: WindowBucket[] = Array.from({ length: bucketCount }, (_, index) => ({
		start: new Date(start + index * bucketMs).toISOString(),
		requests: 0,
		masked: 0,
		placeholders: 0,
	}));

	const placeholderCounts: Record<string, number> = {};
	const entityCounts: Record<string, number> = {};
	const secretCounts: Record<string, number> = {};
	let maskedRequests = 0;
	let errorRequests = 0;
	let totalPlaceholders = 0;
	let truncatedPreviews = 0;
	let scanSum = 0;
	let scanCount = 0;
	let latencySum = 0;
	let latencyCount = 0;

	for (let logIndex = 0; logIndex < logs.length; logIndex++) {
		// Yield periodically so large summaries never starve /health for OpenCode's fail-closed probe.
		if (logIndex > 0 && logIndex % 32 === 0) {
			await new Promise<void>((resolve) => setImmediate(resolve));
		}
		const log = logs[logIndex];
		if (!log) continue;
		const placeholders = countPlaceholders(log.masked_content);
		const placeholderTotal = Object.values(placeholders).reduce((sum, count) => sum + count, 0);
		const isMasked = Boolean(log.pii_detected) || Boolean(log.secrets_detected) || placeholderTotal > 0;
		if (isMasked) maskedRequests += 1;
		if (typeof log.status_code === "number" && log.status_code >= 400) errorRequests += 1;
		if ((log.masked_content?.length ?? 0) >= PREVIEW_TRUNCATION_THRESHOLD) truncatedPreviews += 1;
		totalPlaceholders += placeholderTotal;

		if (Number.isFinite(log.scan_time_ms)) {
			scanSum += log.scan_time_ms;
			scanCount += 1;
		}
		if (Number.isFinite(log.latency_ms)) {
			latencySum += log.latency_ms;
			latencyCount += 1;
		}

		sumCounts(placeholderCounts, placeholders);
		for (const entity of parseCommaList(log.entities)) {
			entityCounts[entity] = (entityCounts[entity] ?? 0) + 1;
		}
		for (const secret of parseCommaList(log.secrets_types)) {
			secretCounts[secret] = (secretCounts[secret] ?? 0) + 1;
		}

		const timestamp = new Date(log.timestamp).getTime();
		if (Number.isFinite(timestamp) && timestamp >= start) {
			const index = Math.min(bucketCount - 1, Math.max(0, Math.floor((timestamp - start) / bucketMs)));
			const bucket = buckets[index];
			if (bucket) {
				bucket.requests += 1;
				if (isMasked) bucket.masked += 1;
				bucket.placeholders += placeholderTotal;
			}
		}
	}

	return {
		window_seconds: windowSeconds,
		since: windowSeconds > 0 ? new Date(since).toISOString() : null,
		bucket_seconds: bucketSeconds,
		bucket_start: new Date(start).toISOString(),
		requests: logs.length,
		masked_requests: maskedRequests,
		error_requests: errorRequests,
		total_placeholders: totalPlaceholders,
		placeholder_counts: placeholderCounts,
		entity_counts: entityCounts,
		secret_counts: secretCounts,
		truncated_previews: truncatedPreviews,
		avg_scan_time_ms: scanCount > 0 ? Math.round(scanSum / scanCount) : 0,
		avg_latency_ms: latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0,
		timeline: buckets,
		sampled_requests: logs.length,
		sample_limit: SUMMARY_SAMPLE_LIMIT,
		sample_capped: sampleCapped,
	};
}

// Relative to the working directory, like config.yaml. The stylesheet limits
// Tailwind's class scan to the dashboard views.
const DASHBOARD_CSS_INPUT = "src/views/dashboard/tailwind.css";

type DashboardAuth = Config["dashboard"]["auth"];

/**
 * Builds the dashboard's Tailwind CSS
 */
function buildDashboardCss(): Promise<string> {
	return buildCss({ in: DASHBOARD_CSS_INPUT, minify: true });
}

/**
 * Creates the dashboard routes, behind basic auth when `auth` is set
 */
export function createDashboardRoutes(
	auth: DashboardAuth = getConfig().dashboard.auth,
	buildStyles: () => Promise<string> = buildDashboardCss,
): Hono {
	const routes = new Hono();

	if (auth) {
		routes.use(
			"*",
			basicAuth({
				username: auth.username,
				password: auth.password,
				realm: "PasteGuard Dashboard",
			}),
		);
	}

	// Build the CSS on the first request and reuse it. hono-tailwind's tailwind() middleware
	// rebuilds it on every request unless it writes the CSS to a file on disk.
	let css: Promise<string> | undefined;

	/**
	 * GET /dashboard/tailwind.css - Dashboard styles
	 */
	routes.get("/tailwind.css", async (c) => {
		css ??= buildStyles().catch((error: unknown) => {
			css = undefined;
			throw error;
		});

		return c.body(await css, 200, {
			"Content-Type": "text/css; charset=utf-8",
			"Cache-Control": "no-store",
		});
	});

	/**
	 * GET /api/logs - Get recent request logs
	 */
	routes.get("/api/logs", zValidator("query", LogsQuerySchema), async (c) => {
		const { limit, offset } = c.req.valid("query");

		const logger = getLogger();
		const logs = await logger.getLogs(limit, offset);
		const enriched = logs.map((log) => {
			const id = comparisonKey(log.masked_content);
			return {
				...log,
				comparison_id: id ?? null,
				has_comparison: Boolean(id && getComparisonById(id)),
			};
		});

		return c.json({
			logs: enriched,
			pagination: {
				limit,
				offset,
				count: enriched.length,
			},
		});
	});

	/**
	 * GET /api/compare - Retrieve in-memory original vs masked comparison
	 */
	const CompareQuerySchema = z.object({
		id: z.string().regex(/^[a-f0-9]{64}$/),
	});

	routes.get("/api/compare", zValidator("query", CompareQuerySchema), (c) => {
		const { id } = c.req.valid("query");
		const record = getComparisonById(id);
		if (!record) {
			return c.json(
				{
					error: "comparison_unavailable",
					message:
						"Original-vs-masked comparison is not available. It is stored in memory only and expires on restart, LRU eviction, or when comparison capture is disabled.",
				},
				404,
			);
		}
		return c.json(record);
	});

	/**
	 * GET /api/summary - Windowed masking summary
	 */
	routes.get("/api/summary", zValidator("query", SummaryQuerySchema), async (c) => {
		const { window: windowSeconds } = c.req.valid("query");
		const logger = getLogger();
		const rawLogs = await logger.getLogs(SUMMARY_SAMPLE_LIMIT, 0);
		const cutoff = windowSeconds > 0 ? Date.now() - windowSeconds * 1000 : 0;
		const logs =
			cutoff > 0
				? rawLogs.filter((log) => new Date(log.timestamp).getTime() >= cutoff)
				: rawLogs;

		return c.json(
			await buildWindowSummary(logs, windowSeconds, rawLogs.length >= SUMMARY_SAMPLE_LIMIT),
		);
	});

	/**
	 * GET /api/stats - Get statistics
	 */
	routes.get("/api/stats", async (c) => {
		const config = getConfig();
		const logger = getLogger();
		const stats = await logger.getStats();
		const entityStats = await logger.getEntityStats();

		return c.json({
			...stats,
			entity_breakdown: entityStats,
			mode: config.mode,
		});
	});

	/**
	 * GET /dashboard - Dashboard HTML UI
	 */
	routes.get("/", (c) => {
		return c.html(<DashboardPage />);
	});

	return routes;
}

export const dashboardRoutes = createDashboardRoutes();
