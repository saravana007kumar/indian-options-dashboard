export type TradeLeg = {
  index: string;
  parentIndex: string;
  entryDate: string;
  entryTime: string;
  exitDate: string;
  exitTime: string;
  type: "CE" | "PE" | "";
  strike: number | null;
  side: "Buy" | "Sell" | "";
  qty: number;
  entryPrice: number | null;
  exitPrice: number | null;
  vix: number | null;
  pnl: number;
};

export type TradeSession = {
  index: string;
  entryDate: string;
  entryTime: string;
  exitDate: string;
  exitTime: string;
  vix: number | null;
  pnl: number;
  legs: TradeLeg[];
  earlyExit: boolean;
  durationMin: number | null;
};

export type TradesBook = {
  id: string;
  uploadedAt: string;
  fileName: string;
  rawParentCount: number;
  sessions: TradeSession[];
  tradingDays: number;
  startDate: string;
  endDate: string;
  totalPnl: number;
  note: string;
};

export type DayContext = {
  date: string;
  nifty?: {
    open: number;
    high: number;
    low: number;
    close: number;
    rangePts: number;
    rangePct: number;
    changePts: number;
    changePct: number;
  };
  vix?: {
    open: number;
    high: number;
    low: number;
    close: number;
  };
  intraday?: {
    interval: string;
    bars: number;
    maxRunUpPts: number;
    maxDrawdownPts: number;
    trendBias: "up" | "down" | "range";
  };
  book?: {
    sessions: number;
    dayPnl: number;
    sessionPnls: number[];
    avgVixReported: number | null;
  };
  error?: string;
};
