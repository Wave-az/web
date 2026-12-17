import type { AnalysisResponse } from "../App";

// Demo mode: builds a plausible analysis without calling the backend.
// Inputs are generated from the zone's bounding box (the same zone always
// gives the same result); the risk formulas, labels and panel text mirror
// suitability_analysis.py in Wave-az/api.

type BBox = [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]

function seededRandom(bbox: BBox): () => number {
  let seed = 0;
  for (const value of bbox) {
    seed = (Math.imul(seed ^ Math.round(value * 1e4), 2654435761) + 0x9e3779b9) | 0;
  }
  // mulberry32
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const scale01 = (x: number, lo: number, hi: number) =>
  clamp01((x - lo) / (hi - lo));
const round2 = (x: number) => Math.round(x * 100) / 100;

function faoClass(score: number): string {
  if (score >= 75) return "S1 (Highly suitable)";
  if (score >= 55) return "S2 (Moderately suitable)";
  if (score >= 35) return "S3 (Marginally suitable)";
  return "N (Not suitable)";
}

function riskLabel(score: number, strongName = "High"): string {
  if (score < 0.33) return "Low";
  if (score < 0.66) return "Medium";
  return strongName;
}

export function generateDemoAnalysis(
  bbox: BBox,
  timeWindow: { start_date: string; end_date: string }
): AnalysisResponse {
  const rand = seededRandom(bbox);
  const between = (lo: number, hi: number) => lo + rand() * (hi - lo);

  // FAO-style land qualities (0-1), spread around an overall quality for the
  // zone so different zones land across the whole red-to-green range
  const base = between(0.2, 0.95);
  const quality = () => Math.max(0.05, Math.min(0.99, base + between(-0.15, 0.15)));
  const MQ = quality(); // moisture
  const EQ = quality(); // excess water
  const TQ = quality(); // terrain
  const TRQ = quality(); // temperature
  const AQ = quality(); // accessibility

  const waterChangePct = between(-35, 40);
  const rainRatio = between(0.6, 1.5);
  const seasonalityScore = between(0.1, 0.8);

  const score = Math.round(
    Math.max(
      15,
      Math.min(95, (0.3 * MQ + 0.2 * EQ + 0.2 * TQ + 0.15 * TRQ + 0.15 * AQ) * 100)
    )
  );
  const fao = faoClass(score);

  const flood = clamp01(
    0.5 * scale01(Math.max(0, waterChangePct), 5, 50) +
      0.3 * (1 - EQ) +
      0.2 * scale01(Math.max(0, rainRatio - 1), 0, 0.8)
  );
  const dryness = clamp01(
    0.4 * scale01(Math.abs(Math.min(0, waterChangePct)), 5, 50) +
      0.4 * (1 - MQ) +
      0.2 * scale01(Math.max(0, 1 - rainRatio), 0, 0.6)
  );
  const shoreline = clamp01(
    0.6 * scale01(Math.abs(waterChangePct), 5, 50) + 0.4 * seasonalityScore
  );

  const floodLabel = riskLabel(flood);
  const drynessLabel = riskLabel(dryness);
  const shorelineLabel = riskLabel(shoreline);
  const seasonalityLabel = riskLabel(seasonalityScore, "Strong");

  const floodBullets = ["High water levels"];
  if (floodLabel === "Medium" || floodLabel === "High") {
    floodBullets.push("Rapid flow increase", "Soil saturation", "Rainfall surge");
  }
  if (floodLabel === "High") floodBullets.push("Critical threshold approached");

  const outlookBullets = [`Current suitability: ${score}/100 (${fao})`];
  if (floodLabel === "Medium" || floodLabel === "High") {
    outlookBullets.push("Monitor for potential flooding in the coming weeks");
  }
  if (seasonalityLabel === "Strong") {
    outlookBullets.push("Water conditions are highly seasonal");
  }

  const [minLng, minLat, maxLng, maxLat] = bbox;
  return {
    location_id: `demo-${((minLat + maxLat) / 2).toFixed(4)}-${(
      (minLng + maxLng) / 2
    ).toFixed(4)}`,
    time_window: timeWindow,
    suitability: {
      score,
      fao_class: fao,
      components: {
        moisture_quality: round2(MQ),
        excess_water_quality: round2(EQ),
        terrain_quality: round2(TQ),
        temperature_quality: round2(TRQ),
        accessibility_quality: round2(AQ),
      },
    },
    risks: {
      flood: {
        score: round2(flood),
        label: floodLabel,
        footnote: "Based on water change, excess water quality, and rainfall surplus",
      },
      dryness: {
        score: round2(dryness),
        label: drynessLabel,
        footnote: "Based on water loss, moisture quality, and rainfall deficit",
      },
      shoreline: {
        score: round2(shoreline),
        label: shorelineLabel,
        footnote: "Based on water change magnitude and seasonality",
      },
      seasonality: {
        score: round2(seasonalityScore),
        label: seasonalityLabel,
        footnote: "Based on NDWI time series variability",
      },
    },
    summary_panels: {
      flood_risk: { title: "Flood Risk", bullets: floodBullets },
      water_snapshot: {
        title: "Water Snapshot",
        bullets: [
          "Current water extent vs baseline",
          "Recent rainfall anomalies",
          "Soil moisture conditions",
          "Short-term flood/dryness outlook",
        ],
      },
      difference: {
        title: "Difference",
        bullets: [
          `${Math.abs(waterChangePct).toFixed(1)}% ${
            waterChangePct >= 0 ? "increase" : "decrease"
          } in water levels vs baseline`,
        ],
      },
      risk_breakdown: {
        title: "Risk Breakdown",
        bullets: [
          `Flood risk: ${floodLabel}`,
          `Dryness risk: ${drynessLabel}`,
          `Shoreline risk: ${shorelineLabel}`,
          `Seasonality: ${seasonalityLabel}`,
        ],
      },
      outlook: { title: "Outlook Panel", bullets: outlookBullets },
    },
  };
}
