/** Options OI intelligence — types shared across feature / detect / inference / NL layers. */

export type Severity = "info" | "warning" | "high";
export type Sentiment = "positive" | "negative" | "neutral";

export type StrikeFeat = {
  strike: number;
  callOi: number;
  putOi: number;
  callOiChg: number;
  putOiChg: number;
};

export type SnapInput = {
  timestamp: string;
  niftySpot: number;
  totalCallOi: number;
  totalPutOi: number;
  callOiChange: number;
  putOiChange: number;
  netOiFlow: number;
  pcr: number;
  pcrChange: number | null;
  spotMove: number | null;
  spotMovePct: number | null;
  marketBias: string;
  atmStrike?: number | null;
  strikes?: StrikeFeat[];
};

export type StraddlePoint = {
  timestamp: string;
  straddlePrice: number;
  cePrice: number;
  pePrice: number;
  spot: number;
  strike: number;
};

export type BarFeatures = {
  timestamp: string;
  spot: number;
  atm: number;
  callOiChange: number;
  putOiChange: number;
  netOiFlow: number;
  pcr: number;
  pcrChange: number;
  spotMove: number;
  spotMovePct: number;
  marketBias: string;
  /** Highest CE OI strike */
  callWall: number | null;
  /** Highest PE OI strike */
  putWall: number | null;
  callWallOi: number;
  putWallOi: number;
  distToCallWall: number | null;
  distToPutWall: number | null;
  straddlePrice: number | null;
  straddleChg: number | null;
  straddleChgPct: number | null;
  /** Rolling windows (up to 20 bars) */
  rollNetMean: number;
  rollNetStd: number;
  rollPcrMean: number;
  rollPcrStd: number;
  rollSpotMoveMean: number;
  rollSpotMoveStd: number;
  netZ: number | null;
  pcrZ: number | null;
  spotMoveZ: number | null;
  idx: number;
};

export type InferenceLabel =
  | "fresh_call_writing"
  | "fresh_put_writing"
  | "long_buildup_ce"
  | "long_buildup_pe"
  | "short_covering_ce"
  | "short_covering_pe"
  | "long_unwinding"
  | "straddle_writing"
  | "approach_call_wall"
  | "approach_put_wall"
  | "oi_anomaly"
  | "pcr_anomaly"
  | "premium_anomaly";

export type EventMessage = {
  id: string;
  timestamp: string;
  severity: Severity;
  /** Spot-bullish → green, spot-bearish → red, else white/neutral */
  sentiment: Sentiment;
  title: string;
  body: string;
  confidence: number;
  strike?: number;
  tags: string[];
  reasons: string[];
  label: InferenceLabel;
};
