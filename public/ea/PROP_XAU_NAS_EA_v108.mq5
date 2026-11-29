//+------------------------------------------------------------------+
//| PROP_XAU_NAS_EA.mq5 — v1 XAU + v1 NAS dalam SATU EA, dengan       |
//| penjaga aturan prop firm (FundingPips 2 Step Standard dsb.).       |
//|                                                                    |
//| v1.08 (29 Nov 2026):                                               |
//|  1) Kiriman harga live ke website (InpPriceFeed): bid/ask + candle |
//|     M1 emas & Nasdaq tiap InpFeedSec detik, candle M15/H1/H4/D1     |
//|     bergiliran tiap 30 s, plus saldo & floating per metode.         |
//|  2) Tiga metode BUY Nasdaq baru (riset 29 Nov 2026, Claude+Gravity):|
//|     NAS IBS: hari NY (tutup 17:00 NY) IBS<=0,2 & RSI2<25 -> BUY     |
//|       19:00 NY, SL 1,5 ATR14 D1, TP 0,5R                            |
//|     NAS N2 : H4 (UTC) close < EMA20 - 2,2 ATR14 H4 & close D1 NY    |
//|       kemarin > EMA200 D1 -> BUY, SL 2,5 ATR14 H4, TP 1R            |
//|     NAS N1 : 13:00-16:00 NY turun >= 1,8 ATR14 H1 -> BUY 16:00 NY,  |
//|       SL 1,2 ATR14 D1 (hari NY), TP 1R                              |
//|     MAKS 1 POSISI NASDAQ untuk SEMUA metode NAS (v1 NAS juga).      |
//|     Gabungan 2018-Okt 2026: rasio untung/turun 1,34 -> 1,74.        |
//|  v1 XAU, v1 Level dan v1 NAS: aturan SAMA dengan v1.07.             |
//| v1.07 (22 Nov 2026): akun CENT (saldo USC) dilaporkan ke website dalam  |
//|   dolar (dibagi 100); simbol Nasdaq yang tidak ada di akun tidak lagi   |
//|   menghentikan EA (v1 NAS dimatikan otomatis); rem rugi total tersimpan |
//|   (tetap berhenti setelah MT5/VPS restart). Batas rugi harian / total   |
//|   TIDAK menutup paksa posisi (InpCloseAtLimit = false): EA hanya        |
//|   berhenti membuka posisi baru; posisi terbuka jalan sampai TP/SL.      |
//|   InpRiskFromBalance = true: risiko % dari saldo saat ini (bunga        |
//|   berbunga) dengan batas rugi tetap dihitung dari InpAccountSize.       |
//| v1.06 (22 Nov 2026): v1 XAU NYALA lagi, v1 Level hanya BUY       |
//|   (Level SELL emas rugi di riset 2005-26: -0,003x/trade). Rencana:  |
//|   Level BUY + v1 XAU (dengan BEP) + v1 NAS.                         |
//| v1.05 (20 Nov 2026): v1 XAU MATI bawaan (plan FX2 = Level + NAS). |
//| Tiga metode tetap TERPISAH (tidak digabung):                       |
//|  v1 XAU (emas)   = sama persis dengan XAU_v2_EA v1.15 (volbreak-v5)|
//|  v1 Level (emas) = website metode level-v3 (v1.02, 15 Nov 2026)    |
//|  v1 NAS (Nasdaq) = sama persis dengan NAS_v1_EA v1.01              |
//|  Masing-masing punya magic number sendiri (jurnal website terpisah)|
//|                                                                    |
//| Pasang di SATU chart saja (simbol apa pun, timeframe apa pun).     |
//| EA membaca data emas & Nasdaq sendiri (nama simbol di pengaturan). |
//|                                                                    |
//| Risiko per trade = InpRiskPercent % dari InpAccountSize (ukuran    |
//| akun awal, seperti cara prop firm menghitung batas).               |
//|                                                                    |
//| Penjaga prop firm (semua dihitung dari InpAccountSize):            |
//|  - Target: equity >= target -> semua posisi EA ditutup, EA berhenti|
//|    membuka posisi (fase lulus). Target 0 = mati (akun funded).     |
//|  - Rugi harian: rugi hari ini (dari saldo/equity tertinggi saat    |
//|    hari server mulai) mencapai batas − buffer -> semua posisi EA   |
//|    ditutup, tidak ada entry baru sampai hari server berikutnya.    |
//|  - Rugi total: equity turun ke batas − buffer -> semua posisi EA   |
//|    ditutup, tidak ada entry baru.                                  |
//|  - Berita (opsional, untuk akun funded): tidak buka posisi dalam   |
//|    InpNewsMinutes menit sebelum/sesudah berita USD berdampak tinggi|
//|    (kalender ekonomi bawaan MT5).                                  |
//|  - Sebelum entry: lot dikecilkan bila "rugi terburuk" (semua posisi|
//|    terbuka kena SL + trade baru kena SL) bisa melewati batas harian|
//|    atau total − buffer, dan bila margin bebas tidak cukup.         |
//|                                                                    |
//| WAJIB: Tools → Options → Expert Advisors → centang "Allow WebRequest|
//| for listed URL" lalu tambahkan alamat website (untuk laporan).     |
//| Uji dulu di akun trial / demo. Trading berisiko; hasil backtest    |
//| bukan jaminan hasil nyata.                                         |
//+------------------------------------------------------------------+
#property copyright "XAUUSD Research"
#property version   "1.08"
#property strict

#include <Trade/Trade.mqh>

input group "Strategi"
input bool   InpUseXau       = true;       // Jalankan v1 XAU (emas, volbreak + BEP) — NYALA lagi sejak v1.06
input string InpXauSymbol    = "XAUUSD";   // Nama simbol emas di broker ini
input bool   InpUseLvl       = true;       // Jalankan v1 Level (emas, simbol sama dengan v1 XAU)
input bool   InpLvlSell      = false;      // v1 Level: ikut SELL? (v1.06: MATI — Level SELL emas rugi di riset 2005-26)
input bool   InpUseNas       = true;       // Jalankan v1 NAS (Nasdaq)
input bool   InpUseNasIbs    = true;       // v1.08: NAS IBS (BUY 19:00 NY setelah hari NY tutup lemah, TP 0,5R)
input bool   InpUseNasN2     = true;       // v1.08: NAS N2 (BUY saat H4 jatuh jauh di bawah EMA20, tren D1 naik, TP 1R)
input bool   InpUseNasN1     = true;       // v1.08: NAS N1 (BUY 16:00 NY setelah jatuh tajam 13-16 NY, TP 1R)
input string InpNasSymbol    = "NDX100";   // Nama simbol Nasdaq di broker ini (FundingPips: NDX100, Exness: USTEC)
input double InpRiskPercent  = 0.75;       // Risiko per trade (% dari ukuran akun). Saran: challenge 0,5-0,75, funded 0,4
input bool   InpRiskFromBalance = false;   // true = risiko % dari SALDO saat ini (bunga berbunga); false = % dari InpAccountSize (dolar tetap). Batas rugi tetap dari InpAccountSize
input bool   InpTrade        = true;       // true = pasang order; false = hanya tulis sinyal ke log

input group "Aturan prop firm"
input double InpAccountSize  = 10000;      // Ukuran akun awal dalam mata uang akun (akun CENT: $200 = 20000). 0 = risiko dari equity, penjaga prop mati
input double InpTargetPct    = 8.0;        // Target fase (%): Fase 1 = 8, Fase 2 = 5, funded = 0 (mati)
input double InpDailyLimitPct = 5.0;       // Batas rugi harian prop firm (%)
input double InpMaxLossPct   = 10.0;       // Batas rugi total prop firm (%)
input double InpBufferPct    = 1.0;        // EA berhenti sekian % SEBELUM batas (jarak aman)
input bool   InpCloseAtLimit = false;      // true = batas rugi harian/total MENUTUP semua posisi EA; false = hanya berhenti membuka posisi baru (posisi jalan sampai TP/SL)
input int    InpMinTradingDays = 3;        // Minimal hari trading per fase (FundingPips 2 Step Standard = 3)
input int    InpNewsMinutes  = 0;          // Tidak buka posisi X menit sebelum/sesudah berita USD berdampak tinggi (challenge 0, funded 5)
input int    InpFridayCloseUtc = -1;       // Akun yang melarang posisi akhir pekan: jam UTC hari Jumat untuk menutup semua posisi EA (mis. 20). -1 = mati

input group "Teknis"
input double InpXauMaxSpread = 0.60;       // Emas: lewati entry jika spread (harga) di atas ini
input double InpNasMaxSpread = 4.0;        // Nasdaq: lewati entry jika spread (poin) di atas ini
input long   InpXauMagic     = 20261102;   // Magic v1 XAU (sama dengan EA lama → jurnal v1 XAU)
input long   InpNasMagic     = 20261107;   // Magic v1 NAS (sama dengan EA lama → jurnal v1 NAS)
input long   InpLvlMagic     = 20261115;   // Magic v1 Level (jurnal v1 Level)
input long   InpIbsMagic     = 20261130;   // v1.08: magic NAS IBS
input long   InpN2Magic      = 20261131;   // v1.08: magic NAS N2
input long   InpN1Magic      = 20261132;   // v1.08: magic NAS N1
input int    InpXauSlippagePts = 30;       // Slippage maksimum emas (points)
input int    InpNasSlippagePts = 300;      // Slippage maksimum Nasdaq (points)
input bool   InpPriceFeed    = true;       // v1.08: kirim harga live (bid/ask + candle) ke website untuk chart & floating real-time
input int    InpFeedSec      = 5;          // v1.08: jeda kiriman harga live (detik, min 3)
input string InpReportUrl    = "https://xauusd-research.vercel.app/api/ea/report"; // Alamat laporan website
input string InpEaKey        = "";         // Kunci EA dari website (Atur → EA). Kosong = tidak lapor
input int    InpTesterUtcOffset = 0;       // KHUSUS Strategy Tester: offset jam server − UTC. -99 = otomatis GMT+2/+3

//--- v1 XAU constants (volbreak-v5)
const double X_VOL_K   = 0.5;
const double X_SL_ATR  = 0.35;
const double X_BODY_MIN = 0.5;
//--- v1 NAS constants (nas-donchian-v1)
const int    N_DON_N   = 20;
const int    N_GAP     = 2;
const double N_SL_ATR  = 0.2;
const int    N_NY_FROM = 10, N_NY_TO = 16;
//--- v1 Level constants (level-v3)
const int    L_PIV     = 3;        // swing pivot: 3 H1 candles left & right
const int    L_BACK    = 119;      // a level may be at most 119 H1 candles old
const int    L_WIN     = 200;      // H1 candles the level search looks at (same window as the website)
const double L_NEAR    = 0.25;     // a touch = within 0.25 x ATR14 H1 of the level
const double L_SL_ATR  = 1.5;      // SL = level -/+ 1.5 x ATR14 H1
//--- shared
const double RR      = 2.0;
const int    H4_WIN  = 1000;
const int    D1_WIN  = 1000;
const int    ATR_WIN = 400;

CTrade tradeX, tradeN, tradeL, tradeI, tradeN2, tradeN1;
string XS, NS;
bool   gUseNas = true;                       // v1.07: v1 NAS off automatically when the Nasdaq symbol is missing (e.g. cent account)
double gMoneyDiv = 1.0;                       // v1.07: 100 on a cent account (balance in USC) -> website gets dollars

struct Bar { datetime t; double o, h, l, c; };

//====================================================================
// shared helpers
//====================================================================
bool UsDst(datetime t)
{
   MqlDateTime d; TimeToStruct(t, d);
   if(d.mon < 3 || d.mon > 11) return false;
   if(d.mon > 3 && d.mon < 11) return true;
   int firstSun = 1 + (7 - ((d.day_of_week - (d.day - 1) % 7) + 7) % 7) % 7;
   if(d.mon == 3) return d.day >= firstSun + 7;
   return d.day < firstSun;
}
int UtcOffset()
{
   if(MQLInfoInteger(MQL_TESTER))
   {
      if(InpTesterUtcOffset != -99) return InpTesterUtcOffset * 3600;
      return (UsDst(TimeCurrent()) ? 3 : 2) * 3600;
   }
   long d = (long)(TimeTradeServer() - TimeGMT());
   return (int)(MathRound(d / 900.0) * 900);
}
double NyHour(long utc)
{
   long ny = utc - 5 * 3600;
   if(UsDst((datetime)ny)) ny += 3600;
   long s = ((ny % 86400) + 86400) % 86400;
   return s / 3600.0;
}
int BuildUtc(const MqlRates &h1[], int n, int off, int periodSec, datetime nowUtc, Bar &out[])
{
   ArrayResize(out, 0, 30000);
   int k = -1; long cur = -1;
   for(int i = 0; i < n; i++)
   {
      long t = (long)h1[i].time - off;
      if(t + 3600 > (long)nowUtc) break;
      long b = (t / periodSec) * periodSec;
      if(b != cur)
      {
         cur = b; k++; ArrayResize(out, k + 1, 30000);
         out[k].t = (datetime)b; out[k].o = h1[i].open; out[k].h = h1[i].high; out[k].l = h1[i].low; out[k].c = h1[i].close;
      }
      else
      {
         out[k].h = MathMax(out[k].h, h1[i].high); out[k].l = MathMin(out[k].l, h1[i].low); out[k].c = h1[i].close;
      }
   }
   if(k >= 0 && (long)out[k].t + periodSec > (long)nowUtc) { k--; ArrayResize(out, k + 1); }
   return k + 1;
}
double EmaLast(const Bar &a[], int n, int len, int win)
{
   int s = MathMax(0, n - win);
   double alpha = 2.0 / (len + 1.0), e = a[s].c;
   for(int i = s + 1; i < n; i++) e = alpha * a[i].c + (1 - alpha) * e;
   return e;
}
double AtrLast(const Bar &a[], int n, int len, int win)
{
   int s = MathMax(1, n - win + 1);
   double alpha = 1.0 / len, e = -1;
   for(int i = s; i < n; i++)
   {
      double pc = a[i - 1].c;
      double tr = MathMax(a[i].h - a[i].l, MathMax(MathAbs(a[i].h - pc), MathAbs(a[i].l - pc)));
      e = (e < 0) ? tr : alpha * tr + (1 - alpha) * e;
   }
   return e;
}
//--- money lost per 1.00 lot when price moves `dist` against the position. v1.01/v1.15 (15 Nov 2026): the LARGEST of three
//    independent estimates (broker profit calculator, tick value, contract size). A FundingPips demo reported a far too small tick
//    value for XAUUSD: the EA computed 5.00 lots instead of 0.06 for a 2% risk (12 Nov 2026, -4.2% before the daily guard closed it).
double LossPerLot(string sym, double dist)
{
   if(dist <= 0) return 0;
   double worst = 0, p = 0, px = SymbolInfoDouble(sym, SYMBOL_BID);
   if(px > dist && OrderCalcProfit(ORDER_TYPE_BUY, sym, 1.0, px, px - dist, p) && p < 0) worst = -p;
   double tv = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_VALUE_LOSS);
   if(tv <= 0) tv = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_VALUE);
   double ts = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_SIZE);
   if(tv > 0 && ts > 0) worst = MathMax(worst, dist / ts * tv);
   double cs = SymbolInfoDouble(sym, SYMBOL_TRADE_CONTRACT_SIZE);
   if(cs > 0 && SymbolInfoString(sym, SYMBOL_CURRENCY_PROFIT) == AccountInfoString(ACCOUNT_CURRENCY)) worst = MathMax(worst, dist * cs);
   return worst;
}
//--- one line at start: what 1.00 lot loses on a move of `dist` by each method (check that the three agree)
void LotCheck(string sym, double dist)
{
   double p = 0, px = SymbolInfoDouble(sym, SYMBOL_BID), a = 0;
   if(px > dist && OrderCalcProfit(ORDER_TYPE_BUY, sym, 1.0, px, px - dist, p)) a = -p;
   double tv = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_VALUE_LOSS); if(tv <= 0) tv = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_VALUE);
   double ts = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_SIZE), cs = SymbolInfoDouble(sym, SYMBOL_TRADE_CONTRACT_SIZE);
   PrintFormat("Cek lot %s: 1.00 lot, harga bergerak %.2f = rugi %.2f (kalkulator broker) / %.2f (tick value %.5f, tick %.5f) / %.2f (kontrak %.2f). Dipakai: %.2f",
               sym, dist, a, ts > 0 ? dist / ts * tv : 0, tv, ts, dist * cs, cs, LossPerLot(sym, dist));
}
//--- lot for a money risk and an SL distance (price) on `sym`, rounded DOWN to the volume step; 0 if below the broker minimum
double LotFor(string sym, double riskMoney, double dist)
{
   double step = SymbolInfoDouble(sym, SYMBOL_VOLUME_STEP), mn = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN), mx = SymbolInfoDouble(sym, SYMBOL_VOLUME_MAX);
   double perLot = LossPerLot(sym, dist);
   if(perLot <= 0 || step <= 0 || riskMoney <= 0) return 0;
   double lot = MathFloor(riskMoney / perLot / step + 1e-9) * step;
   if(lot < mn) return 0;
   return MathMin(lot, mx);
}

//====================================================================
// reports to the website (journal + Telegram)
//====================================================================
void Report(string json)
{
   if(MQLInfoInteger(MQL_TESTER)) return;
   if(StringLen(InpEaKey) < 10 || StringLen(InpReportUrl) < 10) return;
   char data[], res[]; string hdr;
   StringToCharArray(json, data, 0, StringLen(json), CP_UTF8);
   int code = WebRequest("POST", InpReportUrl, "Content-Type: application/json\r\n", 5000, data, res, hdr);
   if(code == -1) Print("Laporan gagal (", GetLastError(), "). Tambahkan alamat website di Tools → Options → Expert Advisors → Allow WebRequest.");
   else if(code != 200) Print("Website menolak laporan: HTTP ", code, " ", CharArrayToString(res));
}
void Info(string text, bool err)
{
   Print(text);
   StringReplace(text, "\"", "'");
   Report(StringFormat("{\"key\":\"%s\",\"event\":\"info\",\"text\":\"%s\",\"level\":\"%s\"}", InpEaKey, text, err ? "error" : "info"));
}

string gHistWarn = "";

//--- number of distinct server days with an entry deal on this account (any EA / manual)
int TradingDays()
{
   if(!HistorySelect(0, TimeCurrent() + 86400)) return -1;
   int days[]; int n = 0;
   for(int i = 0; i < HistoryDealsTotal(); i++)
   {
      ulong d = HistoryDealGetTicket(i);
      if(HistoryDealGetInteger(d, DEAL_ENTRY) != DEAL_ENTRY_IN) continue;
      int day = (int)((long)HistoryDealGetInteger(d, DEAL_TIME) / 86400);
      bool seen = false;
      for(int k = 0; k < n; k++) if(days[k] == day) { seen = true; break; }
      if(!seen) { ArrayResize(days, n + 1); days[n++] = day; }
   }
   return n;
}

//====================================================================
// prop firm guard
//====================================================================
int    gDayKey = -1;
double gDayRef = 0;
bool   gTargetHit = false, gDayStop = false, gMaxStop = false;

bool   PropOn() { return InpAccountSize > 0; }
string PGv(string name) { return StringFormat("PROP_%I64d_%s", AccountInfoInteger(ACCOUNT_LOGIN), name); }
int    ServerDay() { return (int)((long)TimeTradeServer() / 86400); }

bool IsNasMagic(long magic) { return magic == InpNasMagic || magic == InpIbsMagic || magic == InpN2Magic || magic == InpN1Magic; }
bool IsOurs(long magic) { return magic == InpXauMagic || magic == InpLvlMagic || IsNasMagic(magic); }
//--- v1.08: at most ONE Nasdaq position for all NAS methods together (as in the backtest)
bool NasOpen()
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk != 0 && IsNasMagic(PositionGetInteger(POSITION_MAGIC)) && PositionGetString(POSITION_SYMBOL) == NS) return true;
   }
   return false;
}

void CloseOurs(string why)
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk == 0 || !IsOurs(PositionGetInteger(POSITION_MAGIC))) continue;
      string sym = PositionGetString(POSITION_SYMBOL);
      CTrade t; t.SetExpertMagicNumber((ulong)PositionGetInteger(POSITION_MAGIC)); t.SetTypeFillingBySymbol(sym);
      t.SetDeviationInPoints(IsNasMagic(PositionGetInteger(POSITION_MAGIC)) ? InpNasSlippagePts : InpXauSlippagePts);
      if(!t.PositionClose(tk)) PrintFormat("Gagal menutup posisi %I64u (%s): %d %s — TUTUP MANUAL!", tk, why, t.ResultRetcode(), t.ResultRetcodeDescription());
   }
}

//--- equity if every open position (all positions of the account) hits its SL now
double WorstEquity()
{
   double w = AccountInfoDouble(ACCOUNT_EQUITY);
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk == 0) continue;
      string sym = PositionGetString(POSITION_SYMBOL);
      double sl = PositionGetDouble(POSITION_SL), vol = PositionGetDouble(POSITION_VOLUME);
      bool buy = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY;
      if(sl <= 0) continue;                                            // manual position without SL: cannot be measured
      double px = buy ? SymbolInfoDouble(sym, SYMBOL_BID) : SymbolInfoDouble(sym, SYMBOL_ASK), p = 0;
      double loss = 0;
      if(OrderCalcProfit(buy ? ORDER_TYPE_BUY : ORDER_TYPE_SELL, sym, vol, px, sl, p) && p < 0) loss = -p;
      double d = buy ? px - sl : sl - px;                              // v1.03: also the conservative per-lot estimate (FundingPips tick value bug)
      if(d > 0) loss = MathMax(loss, LossPerLot(sym, d) * vol);
      w -= loss;
   }
   return w;
}

//--- money that may still be risked on a new trade without the worst case crossing (limit − buffer)
double PropRoom()
{
   if(!PropOn()) return DBL_MAX;
   if(gTargetHit || gDayStop || gMaxStop) return 0;
   double w = WorstEquity();
   double dayFloor = gDayRef - InpAccountSize * (InpDailyLimitPct - InpBufferPct) / 100.0;
   double maxFloor = InpAccountSize * (1.0 - (InpMaxLossPct - InpBufferPct) / 100.0);
   return MathMin(w - dayFloor, w - maxFloor);
}

void PropUpdate()
{
   if(!PropOn()) return;
   double eq = AccountInfoDouble(ACCOUNT_EQUITY), bal = AccountInfoDouble(ACCOUNT_BALANCE);
   int d = ServerDay();
   if(d != gDayKey)
   {
      string k = PGv(StringFormat("dayref_%d", d));
      if(GlobalVariableCheck(k)) gDayRef = GlobalVariableGet(k);
      else
      {
         // v1.03: if the EA starts in the middle of the day, rebuild the balance at the start of the server day from today's deals
         double startBal = bal;
         datetime d0 = (datetime)((long)d * 86400);
         if(HistorySelect(d0, TimeCurrent() + 60))
            for(int i = 0; i < HistoryDealsTotal(); i++)
            {
               ulong dl = HistoryDealGetTicket(i);
               if((datetime)HistoryDealGetInteger(dl, DEAL_TIME) < d0) continue;
               long ty = HistoryDealGetInteger(dl, DEAL_TYPE);
               if(ty != DEAL_TYPE_BUY && ty != DEAL_TYPE_SELL) continue;      // deposits / withdrawals are not trading results
               startBal -= HistoryDealGetDouble(dl, DEAL_PROFIT) + HistoryDealGetDouble(dl, DEAL_SWAP) + HistoryDealGetDouble(dl, DEAL_COMMISSION);
            }
         gDayRef = MathMax(MathMax(bal, eq), startBal);
         GlobalVariableSet(k, gDayRef);
      }
      gDayKey = d;
      gDayStop = GlobalVariableCheck(PGv(StringFormat("daystop_%d", d)));
   }
   if(!gTargetHit && InpTargetPct > 0 && eq >= InpAccountSize * (1.0 + InpTargetPct / 100.0))
   {
      gTargetHit = true; GlobalVariableSet(PGv(StringFormat("target_%.0f", InpTargetPct)), 1);
      CloseOurs("target");
      int td = TradingDays();
      Info(StringFormat("PROP EA: TARGET %.1f%% TERCAPAI (equity %.2f). Semua posisi EA ditutup, EA berhenti membuka posisi. Hari trading: %d dari minimal %d%s", InpTargetPct, eq, td, InpMinTradingDays,
                        td >= InpMinTradingDays ? " - syarat hari terpenuhi." : " - BELUM cukup: buka 1 trade kecil manual (0,01 lot, langsung tutup) di hari-hari berikutnya sampai cukup."), false);
   }
   double maxLine = InpAccountSize * (1.0 - (InpMaxLossPct - InpBufferPct) / 100.0);
   if(!gMaxStop && eq <= maxLine)
   {
      gMaxStop = true; GlobalVariableSet(PGv("maxstop"), 1);          // v1.07: kept across MT5 / VPS restarts
      if(InpCloseAtLimit) CloseOurs("rugi total");
      Info(StringFormat("PROP EA: equity %.2f menyentuh batas rugi total (%.2f = batas %.1f%% − buffer %.1f%%). %s, tidak ada entry baru.", eq, maxLine, InpMaxLossPct, InpBufferPct,
                        InpCloseAtLimit ? "Semua posisi EA ditutup" : "Posisi terbuka dibiarkan sampai TP/SL"), true);
   }
   else if(gMaxStop && eq > maxLine + InpAccountSize * 0.05) { gMaxStop = false; GlobalVariableDel(PGv("maxstop")); }   // v1.07: only a deposit (> 5% above the line) re-opens trading
   double dayLine = gDayRef - InpAccountSize * (InpDailyLimitPct - InpBufferPct) / 100.0;
   if(!gDayStop && eq <= dayLine)
   {
      gDayStop = true; GlobalVariableSet(PGv(StringFormat("daystop_%d", d)), 1);
      if(InpCloseAtLimit) CloseOurs("rugi harian");
      Info(StringFormat("PROP EA: rugi hari ini mencapai batas (equity %.2f, awal hari %.2f, batas %.1f%% − buffer %.1f%%). %s, entry baru mulai lagi besok (hari server).", eq, gDayRef, InpDailyLimitPct, InpBufferPct,
                        InpCloseAtLimit ? "Semua posisi EA ditutup" : "Posisi terbuka dibiarkan sampai TP/SL"), true);
   }
}

//--- v1.03: accounts without weekend holding: from Friday InpFridayCloseUtc:00 UTC close every EA position and open nothing new until Monday
bool WeekendBlock()
{
   if(InpFridayCloseUtc < 0) return false;
   long utc = (long)TimeGMT(); int wd = (int)(((utc / 86400) + 4) % 7);   // 0 = Sunday
   int hr = (int)((utc % 86400) / 3600);
   return (wd == 5 && hr >= InpFridayCloseUtc) || wd == 6 || wd == 0;
}
void WeekendClose()
{
   if(!WeekendBlock()) return;
   bool any = false;
   for(int i = PositionsTotal() - 1; i >= 0; i--) { ulong tk = PositionGetTicket(i); if(tk != 0 && IsOurs(PositionGetInteger(POSITION_MAGIC))) any = true; }
   if(any) { Print("PROP EA: akhir pekan - semua posisi EA ditutup (InpFridayCloseUtc)."); CloseOurs("akhir pekan"); }
}

//--- high-impact USD news within InpNewsMinutes of now (MT5 economic calendar, server time). Not available in the Strategy Tester.
bool NewsNear(string &what)
{
   if(InpNewsMinutes <= 0 || MQLInfoInteger(MQL_TESTER)) return false;
   datetime now = TimeTradeServer();
   MqlCalendarValue v[];
   if(CalendarValueHistory(v, now - InpNewsMinutes * 60, now + InpNewsMinutes * 60, NULL, "USD") <= 0) return false;
   for(int i = 0; i < ArraySize(v); i++)
   {
      MqlCalendarEvent ev;
      if(CalendarEventById(v[i].event_id, ev) && ev.importance == CALENDAR_IMPORTANCE_HIGH) { what = ev.name; return true; }
   }
   return false;
}

//--- shared entry: spread check, risk (with prop room and margin), SL/TP, send
int OpenTrade(CTrade &t, string sym, int s, double sl, double maxSpread, string comment, double rr = RR)
{
   string news = "";
   if(NewsNear(news)) { PrintFormat("%s: lewati, berita USD berdampak tinggi dalam %d menit (%s).", comment, InpNewsMinutes, news); return 0; }
   if(WeekendBlock()) { PrintFormat("%s: lewati, akhir pekan (InpFridayCloseUtc).", comment); return 0; }
   double ask = SymbolInfoDouble(sym, SYMBOL_ASK), bid = SymbolInfoDouble(sym, SYMBOL_BID);
   if(ask - bid > maxSpread) { PrintFormat("%s: spread %.2f > %.2f", comment, ask - bid, maxSpread); return -1; }
   double price = s > 0 ? ask : bid;
   double dist = s * (price - sl);
   if(dist <= 0) { PrintFormat("%s: lewati, harga sudah melewati SL.", comment); return 0; }
   double tp = price + s * rr * dist;
   double base = (PropOn() && !InpRiskFromBalance) ? InpAccountSize : (InpRiskFromBalance ? AccountInfoDouble(ACCOUNT_BALANCE) : AccountInfoDouble(ACCOUNT_EQUITY));
   double risk = base * InpRiskPercent / 100.0;
   double room = PropRoom();
   if(room < risk)
   {
      if(room <= 0) { PrintFormat("%s: lewati, tidak ada ruang risiko (penjaga prop firm).", comment); return 0; }
      PrintFormat("%s: risiko dikecilkan %.2f → %.2f supaya rugi terburuk tidak melewati batas prop firm.", comment, risk, room);
      risk = room;
   }
   double lot = LotFor(sym, risk, dist);
   if(lot <= 0) { PrintFormat("%s: lewati, lot di bawah minimum broker (%.2f) untuk risiko %.2f dan jarak SL %.2f.", comment, SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN), risk, dist); return 0; }
   // margin: shrink the lot if free margin is not enough (low prop-firm leverage)
   double mg = 0;
   if(OrderCalcMargin(s > 0 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL, sym, lot, price, mg) && mg > 0)
   {
      double free = AccountInfoDouble(ACCOUNT_MARGIN_FREE) * 0.9;
      if(mg > free)
      {
         double step = SymbolInfoDouble(sym, SYMBOL_VOLUME_STEP);
         double l2 = MathFloor(lot * free / mg / step + 1e-9) * step;
         if(l2 < SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN)) { PrintFormat("%s: lewati, margin tidak cukup (butuh %.2f, bebas %.2f).", comment, mg, free / 0.9); return 0; }
         PrintFormat("%s: lot dikecilkan %.2f → %.2f karena margin (leverage) tidak cukup.", comment, lot, l2);
         lot = l2;
      }
   }
   int dg = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   bool ok = s > 0 ? t.Buy(lot, sym, 0, NormalizeDouble(sl, dg), NormalizeDouble(tp, dg), comment)
                   : t.Sell(lot, sym, 0, NormalizeDouble(sl, dg), NormalizeDouble(tp, dg), comment);
   if(!ok) { PrintFormat("%s: order gagal: %d %s", comment, t.ResultRetcode(), t.ResultRetcodeDescription()); return 0; }
   return 1;
}

//====================================================================
// v1 XAU (copy of XAU_v2_EA v1.14, symbol = XS)
//====================================================================
datetime gx_lastBar = 0;
long   gx_day = -1;
bool   gx_dayOk = false;
double gx_range = 0, gx_atr = 0, gx_d50 = 0, gx_d200 = 0, gx_lcd = 0;

string XGv(string kind, int side, long key) { return StringFormat("XAUv2_%I64d_%s_%d_%I64d", InpXauMagic, kind, side, key); }

bool XauUsedInBlock(int side, long blockStart, int off)
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk == 0 || PositionGetInteger(POSITION_MAGIC) != InpXauMagic || PositionGetString(POSITION_SYMBOL) != XS) continue;
      long tUtc = (long)PositionGetInteger(POSITION_TIME) - off;
      int s = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? 1 : -1;
      if(s == side && tUtc >= blockStart) return true;
   }
   if(HistorySelect(TimeCurrent() - 6 * 3600, TimeCurrent() + 60))
      for(int i = HistoryDealsTotal() - 1; i >= 0; i--)
      {
         ulong d = HistoryDealGetTicket(i);
         if(HistoryDealGetInteger(d, DEAL_MAGIC) != InpXauMagic || HistoryDealGetString(d, DEAL_SYMBOL) != XS) continue;
         if(HistoryDealGetInteger(d, DEAL_ENTRY) != DEAL_ENTRY_IN) continue;
         long tUtc = (long)HistoryDealGetInteger(d, DEAL_TIME) - off;
         int s = HistoryDealGetInteger(d, DEAL_TYPE) == DEAL_TYPE_BUY ? 1 : -1;
         if(s == side && tUtc >= blockStart) return true;
      }
   return false;
}

void XauBreakeven()
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk == 0 || PositionGetInteger(POSITION_MAGIC) != InpXauMagic || PositionGetString(POSITION_SYMBOL) != XS) continue;
      double op = PositionGetDouble(POSITION_PRICE_OPEN), sl = PositionGetDouble(POSITION_SL), tp = PositionGetDouble(POSITION_TP);
      bool buy = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY;
      if(sl <= 0 || (buy ? sl >= op : sl <= op)) continue;
      double r = MathAbs(op - sl);
      double px = buy ? SymbolInfoDouble(XS, SYMBOL_BID) : SymbolInfoDouble(XS, SYMBOL_ASK);
      if(buy ? px >= op + r : px <= op - r)
      {
         int dg = (int)SymbolInfoInteger(XS, SYMBOL_DIGITS);
         if(tradeX.PositionModify(tk, NormalizeDouble(op, dg), tp)) PrintFormat("v1 XAU breakeven: SL posisi %I64u digeser ke entry %.2f", tk, op);
         else PrintFormat("v1 XAU breakeven gagal (%I64u): %d %s", tk, tradeX.ResultRetcode(), tradeX.ResultRetcodeDescription());
      }
   }
}

double AtrM15(const MqlRates &m[])
{
   int n = ArraySize(m);
   double e = -1;
   for(int i = n - 2; i >= 1; i--)
   {
      double tr = MathMax(m[i].high - m[i].low, MathMax(MathAbs(m[i].high - m[i + 1].close), MathAbs(m[i].low - m[i + 1].close)));
      e = e < 0 ? tr : e + (tr - e) / 14.0;
   }
   return e;
}

void XauCheck()
{
   datetime bar = iTime(XS, PERIOD_M15, 0);
   if(bar == 0 || bar == gx_lastBar) return;
   int off = UtcOffset();
   MqlRates m[];
   ArraySetAsSeries(m, true);
   if(CopyRates(XS, PERIOD_M15, 0, 200, m) < 100) return;          // data not ready yet: try again on the next timer
   gx_lastBar = bar;
   if((long)m[0].time - (long)m[1].time > 900 + 3600) return;          // v1.04: first bar after a weekend / market break: stale setup (the backtest skips it)
   long sigUtc = (long)m[1].time - off;
   long dayStart = (sigUtc / 86400) * 86400;

   double dayOpen = 0;
   for(int i = 1; i < ArraySize(m); i++)
   {
      long t = (long)m[i].time - off;
      if(t < dayStart) break;
      dayOpen = m[i].open;
   }
   if(dayOpen <= 0) return;

   if(dayStart != gx_day)
   {
      gx_dayOk = false;
      MqlRates h1d[];
      ArraySetAsSeries(h1d, false);
      int nhd = CopyRates(XS, PERIOD_H1, 0, 26000, h1d);
      if(nhd < 5000) { Print("v1 XAU: riwayat H1 ", XS, " kurang (", nhd, ")", ". Buka chart ", XS, " H1 dan scroll ke kiri / Tools → Options → Charts → Max bars in chart = Unlimited."); return; }
      Bar d1[];
      int nd = BuildUtc(h1d, nhd, off, 86400, (datetime)dayStart, d1);
      if(nd < 210) return;
      int yi = nd - 1;
      while(yi > 0) { MqlDateTime dt; TimeToStruct(d1[yi].t, dt); if(dt.day_of_week != 0) break; yi--; }
      gx_range = d1[yi].h - d1[yi].l;
      gx_atr = AtrLast(d1, nd, 14, ATR_WIN);
      gx_d50 = EmaLast(d1, nd, 50, D1_WIN); gx_d200 = EmaLast(d1, nd, 200, D1_WIN); gx_lcd = d1[nd - 1].c;
      gx_day = dayStart;
      gx_dayOk = gx_range > 0 && gx_atr > 0;
   }
   if(!gx_dayOk) return;
   double range = gx_range, atr = gx_atr;
   double upL = dayOpen + X_VOL_K * range, dnL = dayOpen - X_VOL_K * range;

   bool crossUp = m[1].close > upL && m[2].close <= upL, crossDn = m[1].close < dnL && m[2].close >= dnL;
   if(!crossUp && !crossDn) return;

   MqlRates h1[];
   ArraySetAsSeries(h1, false);
   int nh = CopyRates(XS, PERIOD_H1, 0, 6000, h1);
   if(nh < 4100) { Print("v1 XAU: riwayat H1 ", XS, " kurang (", nh, ")."); return; }
   Bar h4[];
   int n4 = BuildUtc(h1, nh, off, 14400, (datetime)(sigUtc + 900), h4);
   if(n4 < 210) return;
   double e50 = EmaLast(h4, n4, 50, H4_WIN), e200 = EmaLast(h4, n4, 200, H4_WIN), lc4 = h4[n4 - 1].c;
   bool up = lc4 > e50 && e50 > e200 && gx_lcd > gx_d50;
   bool dn = lc4 < e50 && e50 < e200 && gx_lcd < gx_d50 && gx_d50 < gx_d200;

   long block = (sigUtc / 14400) * 14400;
   for(int s = 1; s >= -1; s -= 2)
   {
      double lv = s > 0 ? upL : dnL;
      bool cross = s > 0 ? crossUp : crossDn;
      if(!cross || !(s > 0 ? up : dn)) continue;
      if(XauUsedInBlock(s, block, off) || GlobalVariableCheck(XGv("blk", s, block))) continue;
      GlobalVariableSet(XGv("blk", s, block), 1);
      string gc = XGv("day", s, dayStart);
      double nth = (GlobalVariableCheck(gc) ? GlobalVariableGet(gc) : 0) + 1;
      GlobalVariableSet(gc, nth);
      string side = s > 0 ? "BUY" : "SELL";
      if(nth == 2) { PrintFormat("v1 XAU: lewati sinyal %s (sinyal ke-2 searah hari ini).", side); continue; }
      double a15 = AtrM15(m);
      if(!(MathAbs(m[1].close - m[1].open) >= X_BODY_MIN * a15)) { PrintFormat("v1 XAU: lewati sinyal %s, badan candle %.2f < %.1f x ATR M15 (%.2f).", side, MathAbs(m[1].close - m[1].open), X_BODY_MIN, a15); continue; }
      double sl = lv - s * X_SL_ATR * atr;
      PrintFormat("Sinyal v1 XAU %s: level %.2f, SL %.2f (ATR D1 %.2f, range %.2f)", side, lv, sl, atr, range);
      if(!InpTrade) break;
      OpenTrade(tradeX, XS, s, sl, InpXauMaxSpread, "v2");
      break;
   }
}


//====================================================================
// v1 Level (website metode level-v3, symbol = XS). Closed H1 candles, UTC.
//  Level  = swing high (BUY) / swing low (SELL) of the H1 candles: highest/lowest of the 3 candles on each side (ties count),
//           at most 119 H1 candles old, confirmed (3 candles to its right closed).
//  Signal = the LAST closed H1 candle closes beyond the OLDEST such level that no earlier close crossed; the level must have been
//           touched 2-3 times (price within 0.25 x ATR14 H1, touches at least 3 candles apart, the pivot itself counts as one).
//  Momentum: the signal candle body (in trade direction) >= ATR14 H1. Trend = aturan 1 (as v1 XAU; SELL also EMA50 D1 < EMA200 D1).
//  2nd signal of the same direction on the same UTC day is skipped (3rd+ allowed). SL = level -/+ 1.5 x ATR14 H1, TP 2R, no BE.
//====================================================================
datetime gl_lastH1 = 0;
long   gl_day = -1;
bool   gl_dayOk = false;
double gl_d50 = 0, gl_d200 = 0, gl_lcd = 0;

string LGv(string kind, int side, long key) { return StringFormat("LVLv1_%I64d_%s_%d_%I64d", InpLvlMagic, kind, side, key); }

void LvlCheck()
{
   datetime bar = iTime(XS, PERIOD_H1, 0);
   if(bar == 0 || bar == gl_lastH1) return;
   int off = UtcOffset();
   MqlRates c[];
   ArraySetAsSeries(c, false);
   if(CopyRates(XS, PERIOD_H1, 1, L_WIN, c) < L_WIN) return;          // data not ready yet: try again on the next timer
   gl_lastH1 = bar;
   if((long)bar - ((long)c[L_WIN - 1].time + 3600) > 3600) return;     // v1.04: stale after a weekend / market break (as the backtest)
   int n = L_WIN, i = n - 1;
   long openUtc = (long)c[i].time - off, closeUtc = openUtc + 3600;
   // ATR14 (Wilder EWM) series over this window, starting at the 2nd candle (same as the website)
   double at[]; ArrayResize(at, n); at[0] = -1;
   double e = -1;
   for(int k = 1; k < n; k++)
   {
      double pc = c[k - 1].close, tr = MathMax(c[k].high - c[k].low, MathMax(MathAbs(c[k].high - pc), MathAbs(c[k].low - pc)));
      e = e < 0 ? tr : e + (tr - e) / 14.0; at[k] = e;
   }
   // levels first (cheap); trend only when a candidate exists
   int cand[2] = {0, 0}; double candLv[2] = {0, 0};
   for(int si = 0; si < 2; si++)
   {
      int side = si == 0 ? 1 : -1;
      for(int k = MathMax(L_PIV, i - L_BACK); k + L_PIV < i; k++)
      {
         double ek = side > 0 ? c[k].high : c[k].low;
         bool piv = true;
         for(int q = k - L_PIV; q <= k + L_PIV && piv; q++) { double eq = side > 0 ? c[q].high : c[q].low; if(side * (eq - ek) > 0) piv = false; }
         if(!piv) continue;
         if(!(side * (c[i].close - ek) > 0)) continue;
         bool early = false; int touches = 1, last = k;
         for(int j = k + L_PIV + 1; j < i; j++)
         {
            if(side * (c[j].close - ek) > 0) { early = true; break; }
            bool nr = at[j] > 0 && (side > 0 ? c[j].high >= ek - L_NEAR * at[j] : c[j].low <= ek + L_NEAR * at[j]);
            if(nr) { if(j - last >= 3) touches++; last = j; }
         }
         if(early) continue;
         if(touches >= 2 && touches <= 3 && side * (c[i].close - c[i].open) >= at[i]) { cand[si] = touches; candLv[si] = ek; }
         break;                                                          // only the oldest level broken on this candle
      }
   }
   if(cand[0] == 0 && cand[1] == 0) return;
   // trend (aturan 1) from H4 / D1 built in UTC from H1, closed by the H1 close
   long dayStart = (openUtc / 86400) * 86400;                        // UTC day of the signal (2nd-signal rule)
   long dCut = (closeUtc / 86400) * 86400;                             // D1 candles completed by the H1 close
   if(dCut != gl_day)
   {
      gl_dayOk = false;
      MqlRates h1d[]; ArraySetAsSeries(h1d, false);
      int nhd = CopyRates(XS, PERIOD_H1, 0, 26000, h1d);
      if(nhd < 5000) { Print("v1 Level: riwayat H1 ", XS, " kurang (", nhd, ")."); gl_lastH1 = 0; return; }
      Bar d1[]; int nd = BuildUtc(h1d, nhd, off, 86400, (datetime)dCut, d1);
      if(nd < 210) return;
      gl_d50 = EmaLast(d1, nd, 50, D1_WIN); gl_d200 = EmaLast(d1, nd, 200, D1_WIN); gl_lcd = d1[nd - 1].c;
      gl_day = dCut; gl_dayOk = true;
   }
   if(!gl_dayOk) return;
   MqlRates h1[]; ArraySetAsSeries(h1, false);
   int nh = CopyRates(XS, PERIOD_H1, 0, 6000, h1);
   if(nh < 4100) { Print("v1 Level: riwayat H1 ", XS, " kurang (", nh, ")."); gl_lastH1 = 0; return; }
   Bar h4[]; int n4 = BuildUtc(h1, nh, off, 14400, (datetime)closeUtc, h4);
   if(n4 < 210) return;
   double e50 = EmaLast(h4, n4, 50, H4_WIN), e200 = EmaLast(h4, n4, 200, H4_WIN), lc4 = h4[n4 - 1].c;
   bool up = lc4 > e50 && e50 > e200 && gl_lcd > gl_d50;
   bool dn = lc4 < e50 && e50 < e200 && gl_lcd < gl_d50 && gl_d50 < gl_d200;
   for(int si = 0; si < 2; si++)
   {
      int s = si == 0 ? 1 : -1;
      if(cand[si] == 0 || !(s > 0 ? up : dn)) continue;
      if(s < 0 && !InpLvlSell) continue;                              // v1.06: Level SELL off (the 2nd-signal counter is per side, so BUY is unchanged)
      string side = s > 0 ? "BUY" : "SELL";
      if(GlobalVariableCheck(LGv("bar", s, (long)c[i].time))) continue;
      GlobalVariableSet(LGv("bar", s, (long)c[i].time), 1);
      string gc = LGv("day", s, dayStart);
      double nth = (GlobalVariableCheck(gc) ? GlobalVariableGet(gc) : 0) + 1;
      GlobalVariableSet(gc, nth);
      if(nth == 2) { PrintFormat("v1 Level: lewati sinyal %s (sinyal ke-2 searah hari ini).", side); continue; }
      double sl = candLv[si] - s * L_SL_ATR * at[i];
      PrintFormat("Sinyal v1 Level %s: close H1 %.2f menembus level %.2f (disentuh %dx), SL %.2f (ATR H1 %.2f)", side, c[i].close, candLv[si], cand[si], sl, at[i]);
      if(!InpTrade) continue;
      OpenTrade(tradeL, XS, s, sl, InpXauMaxSpread, "v1 Level");
   }
}
//====================================================================
// v1 NAS (copy of NAS_v1_EA v1.00, symbol = NS)
//====================================================================
datetime gn_lastH1 = 0;
string   gn_tk = "";
bool     gn_up = false, gn_dn = false;
double   gn_atr = 0;

string NGv(int side, long barTime) { return StringFormat("NASv1_%I64d_%d_%I64d", InpNasMagic, side, barTime); }

bool NasTrendAt(const MqlRates &h1[], int nh, int off, datetime nowUtc, bool &up, bool &dn, double &atr)
{
   Bar h4[], dall[];
   int n4 = BuildUtc(h1, nh, off, 14400, nowUtc, h4);
   int nda = BuildUtc(h1, nh, off, 86400, nowUtc, dall);
   if(n4 < 210 || nda < 1) { up = dn = false; atr = 0; return false; }
   string key = StringFormat("%I64d|%I64d", (long)h4[n4 - 1].t, (long)dall[nda - 1].t);
   if(key == gn_tk) { up = gn_up; dn = gn_dn; atr = gn_atr; return atr > 0; }
   Bar d1[]; int nd = 0;
   ArrayResize(d1, nda);
   for(int i = 0; i < nda; i++)
   {
      MqlDateTime dt; TimeToStruct(dall[i].t, dt);
      if(dt.day_of_week >= 1 && dt.day_of_week <= 5) d1[nd++] = dall[i];
   }
   ArrayResize(d1, nd);
   if(nd < 210) { up = dn = false; atr = 0; }
   else
   {
      double e50 = EmaLast(h4, n4, 50, H4_WIN), e200 = EmaLast(h4, n4, 200, H4_WIN), lc4 = h4[n4 - 1].c;
      double d50 = EmaLast(d1, nd, 50, D1_WIN), d200 = EmaLast(d1, nd, 200, D1_WIN), lcd = d1[nd - 1].c;
      up = lc4 > e50 && e50 > e200 && lcd > d50;
      dn = lc4 < e50 && e50 < e200 && lcd < d50 && d50 < d200;
      atr = AtrLast(d1, nd, 14, ATR_WIN);
   }
   gn_tk = key; gn_up = up; gn_dn = dn; gn_atr = atr;
   return atr > 0;
}

int NasAlignedBreakout(const MqlRates &h1[], int nh, int i, int off, double &atr)
{
   if(i < N_DON_N) return 0;
   double hh = -DBL_MAX, ll = DBL_MAX;
   for(int x = i - N_DON_N; x < i; x++) { hh = MathMax(hh, h1[x].high); ll = MathMin(ll, h1[x].low); }
   bool bu = h1[i].close > hh, bd = h1[i].close < ll;
   if(!bu && !bd) return 0;
   bool up, dn;
   datetime closeUtc = (datetime)((long)h1[i].time - off + 3600);
   if(!NasTrendAt(h1, i + 1, off, closeUtc, up, dn, atr)) return 0;
   if(bu && up) return 1;
   if(bd && dn) return -1;
   return 0;
}

void NasCheck()
{
   datetime bar = iTime(NS, PERIOD_H1, 0);
   if(bar == 0 || bar == gn_lastH1) return;
   int off = UtcOffset();
   MqlRates q[];
   ArraySetAsSeries(q, false);
   if(CopyRates(NS, PERIOD_H1, 1, N_DON_N + 1, q) < N_DON_N + 1) return;   // data not ready yet: try again on the next timer
   gn_lastH1 = bar;
   if((long)bar - ((long)q[N_DON_N].time + 3600) > 3600) return;       // v1.04: stale after a weekend / market break (as the backtest)
   double qh = -DBL_MAX, ql = DBL_MAX;
   for(int x = 0; x < N_DON_N; x++) { qh = MathMax(qh, q[x].high); ql = MathMin(ql, q[x].low); }
   if(!(q[N_DON_N].close > qh) && !(q[N_DON_N].close < ql)) return;

   MqlRates h1[];
   ArraySetAsSeries(h1, false);
   int nh = CopyRates(NS, PERIOD_H1, 1, 26000, h1);
   if(nh < 5000) { Print("v1 NAS: riwayat H1 ", NS, " kurang (", nh, ")", ". Buka chart ", NS, " H1 dan scroll ke kiri / Tools → Options → Charts → Max bars in chart = Unlimited."); return; }
   int k = nh - 1;
   long closeUtc = (long)h1[k].time - off + 3600;

   double hh = -DBL_MAX, ll = DBL_MAX;
   for(int x = k - N_DON_N; x < k; x++) { hh = MathMax(hh, h1[x].high); ll = MathMin(ll, h1[x].low); }
   if(!(h1[k].close > hh) && !(h1[k].close < ll)) return;

   double atr = 0;
   int s = NasAlignedBreakout(h1, nh, k, off, atr);
   if(s == 0) return;
   double atrNow = atr;
   string side = s > 0 ? "BUY" : "SELL";
   int gap = 0;
   for(int g = 1; g <= N_GAP && gap == 0; g++) { double a2; if(NasAlignedBreakout(h1, nh, k - g, off, a2) == s) gap = g; }
   if(gap == 0) { PrintFormat("v1 NAS: breakout %s tanpa breakout searah 1–2 jam sebelumnya — lewati.", side); return; }
   double nyh = NyHour(closeUtc);
   if(!(nyh >= N_NY_FROM && nyh < N_NY_TO)) { PrintFormat("v1 NAS: sinyal %s di luar sesi New York (jam NY %.0f) — lewati.", side, MathFloor(nyh)); return; }
   if(GlobalVariableCheck(NGv(s, (long)h1[k].time))) return;
   GlobalVariableSet(NGv(s, (long)h1[k].time), 1);
   double sl = h1[k].close - s * N_SL_ATR * atrNow;
   PrintFormat("Sinyal v1 NAS %s: close %.2f menembus %s 20 candle (%.2f), lanjutan %d jam, SL %.2f (ATR D1 %.2f), jam NY %.0f",
               side, h1[k].close, s > 0 ? "high" : "low", s > 0 ? hh : ll, gap, sl, atrNow, MathFloor(nyh));
   if(!InpTrade) return;
   if(NasOpen()) { Print("v1 NAS: lewati, sudah ada posisi Nasdaq (maks 1 posisi NAS untuk semua metode)."); return; }
   OpenTrade(tradeN, NS, s, sl, InpNasMaxSpread, "v1 NAS");
}

//====================================================================
// v1.08: NAS IBS / N2 / N1 (BUY only). Backtest 2013-Okt 2026 + gabungan 2018-Okt 2026 (fxlab/grav8-9.py, lab5.py)
//====================================================================
//--- the NY trading day of a UTC time: the day runs 17:00 NY -> 17:00 NY (key = day number)
long NyKey(long utc) { long ny = utc - 5 * 3600; if(UsDst((datetime)ny)) ny += 3600; return (long)MathFloor((ny + 7 * 3600) / 86400.0); }
int  NyWeekday(long utc) { long ny = utc - 5 * 3600; if(UsDst((datetime)ny)) ny += 3600; MqlDateTime d; TimeToStruct((datetime)ny, d); return d.day_of_week; }
//--- completed NY-day candles from H1 (days with fewer than 6 hours are dropped, like the backtest's short stubs)
int BuildNyD1(const MqlRates &h1[], int n, int off, long nowUtc, Bar &out[])
{
   ArrayResize(out, 0, 6000);
   int k = -1, cnt = 0; long cur = -999999;
   for(int i = 0; i < n; i++)
   {
      long t = (long)h1[i].time - off;
      if(t + 3600 > nowUtc) break;
      long key = NyKey(t);
      if(key != cur)
      {
         if(k >= 0 && cnt < 6) k--;                                     // drop the previous short stub
         cur = key; k++; cnt = 0; ArrayResize(out, k + 1, 6000);
         out[k].t = (datetime)(key * 86400); out[k].o = h1[i].open; out[k].h = h1[i].high; out[k].l = h1[i].low; out[k].c = h1[i].close;
      }
      else { out[k].h = MathMax(out[k].h, h1[i].high); out[k].l = MathMin(out[k].l, h1[i].low); out[k].c = h1[i].close; }
      cnt++;
   }
   if(k >= 0 && (cur == NyKey(nowUtc) || cnt < 6)) k--;               // the day still running is not a candle yet
   ArrayResize(out, k + 1);
   return k + 1;
}
//--- RSI (Wilder, like pandas ewm(alpha=1/n)) of the last candle
double RsiLast(const Bar &a[], int n, int len, int win)
{
   int s = MathMax(1, n - win); double up = -1, dn = -1, al = 1.0 / len;
   for(int i = s; i < n; i++)
   {
      double d = a[i].c - a[i - 1].c, u = MathMax(d, 0.0), w = MathMax(-d, 0.0);
      if(up < 0) { up = u; dn = w; } else { up = al * u + (1 - al) * up; dn = al * w + (1 - al) * dn; }
   }
   if(dn <= 0) return 100; return 100 - 100 / (1 + up / dn);
}
string NxGv(string kind, long key) { return StringFormat("NASx_%I64d_%s_%I64d", InpIbsMagic, kind, key); }
datetime gNxWait = 0;                                                  // spread retry: wait 30 s between tries
//--- shared: one NAS position at most; spread too wide -> try again within the window
bool NasTry(CTrade &t, double sl, string comment, double rr)
{
   if(NasOpen()) { PrintFormat("%s: lewati, sudah ada posisi Nasdaq (maks 1 posisi NAS).", comment); return true; }
   if(!InpTrade) { PrintFormat("%s: sinyal (InpTrade = false, tidak pasang order).", comment); return true; }
   int r = OpenTrade(t, NS, 1, sl, InpNasMaxSpread, comment, rr);
   if(r == -1) { gNxWait = TimeCurrent() + 30; PrintFormat("%s: spread masih lebar, dicoba lagi tiap 30 detik sampai menit ke-10 (lewat itu sinyal dilewati).", comment); return false; }
   return true;
}
//--- NAS IBS: at 19:00-19:10 NY (1 h after the 18:00 reopen), the NY day that just closed: IBS <= 0.2 and RSI2 < 25 -> BUY
void IbsCheck()
{
   if(!gUseNas || !InpUseNasIbs) return;
   int off = UtcOffset(); long nowUtc = (long)TimeTradeServer() - off;
   double nyh = NyHour(nowUtc); if(nyh < 19.0 || nyh >= 19.0 + 10.0 / 60 || TimeCurrent() < gNxWait) return;
   int wd = NyWeekday(nowUtc); if(wd == 5 || wd == 6) return;          // Friday / Saturday evening: market closed
   string gv = NxGv("ibs", NyKey(nowUtc)); if(GlobalVariableCheck(gv)) return;
   MqlRates h1[]; ArraySetAsSeries(h1, false);
   int nh = CopyRates(NS, PERIOD_H1, 0, 26000, h1); if(nh < 5000) return;
   Bar d[]; int nd = BuildNyD1(h1, nh, off, nowUtc, d); if(nd < 220) return;
   GlobalVariableSet(gv, 1);
   Bar x = d[nd - 1]; if(x.h <= x.l) return;
   double ibs = (x.c - x.l) / (x.h - x.l), r2 = RsiLast(d, nd, 2, 400), a = AtrLast(d, nd, 14, ATR_WIN);
   if(!(ibs <= 0.2 && r2 < 25.0 && a > 0)) return;
   double sl = SymbolInfoDouble(NS, SYMBOL_ASK) - 1.5 * a;
   PrintFormat("Sinyal NAS IBS BUY: IBS %.2f, RSI2 %.1f, SL %.2f (1,5 x ATR D1 %.2f), TP 0,5R", ibs, r2, sl, a);
   if(!NasTry(tradeI, sl, "NAS IBS", 0.5)) GlobalVariableDel(gv);
}
//--- NAS N1: at 16:00-16:10 NY, the 13:00-16:00 NY move <= -1.8 x ATR14(H1, up to 15:00) -> BUY, SL 1.2 x ATR14 (NY day)
void N1Check()
{
   if(!gUseNas || !InpUseNasN1) return;
   int off = UtcOffset(); long nowUtc = (long)TimeTradeServer() - off;
   double nyh = NyHour(nowUtc); if(nyh < 16.0 || nyh >= 16.0 + 10.0 / 60 || TimeCurrent() < gNxWait) return;
   int wd = NyWeekday(nowUtc); if(wd == 0 || wd == 6) return;
   string gv = NxGv("n1", NyKey(nowUtc)); if(GlobalVariableCheck(gv)) return;
   MqlRates h1[]; ArraySetAsSeries(h1, false);
   int nh = CopyRates(NS, PERIOD_H1, 0, 26000, h1); if(nh < 5000) return;
   int k = nh - 1; while(k > 0 && (long)h1[k].time - off + 3600 > nowUtc) k--;      // last CLOSED H1 bar
   long ck = (long)h1[k].time - off;
   if(MathAbs(NyHour(ck) - 15.0) > 0.01 || k < 420) return;                           // it must be the 15:00-16:00 NY bar
   GlobalVariableSet(gv, 1);
   double e = -1;                                                                    // ATR14 (Wilder) of H1 up to the bar before
   for(int i = MathMax(1, k - 400); i < k; i++) { double pc = h1[i - 1].close, tr = MathMax(h1[i].high - h1[i].low, MathMax(MathAbs(h1[i].high - pc), MathAbs(h1[i].low - pc))); e = e < 0 ? tr : e + (tr - e) / 14.0; }
   if(e <= 0) return;
   if(MathAbs(NyHour((long)h1[k - 2].time - off) - 13.0) > 0.01) return;             // 13:00 NY bar missing (gap)
   double drop = (h1[k].close - h1[k - 2].open) / e;
   if(drop > -1.8) return;
   Bar d[]; int nd = BuildNyD1(h1, nh, off, nowUtc, d); if(nd < 220) return;
   double a = AtrLast(d, nd, 14, ATR_WIN); if(a <= 0) return;
   double sl = SymbolInfoDouble(NS, SYMBOL_ASK) - 1.2 * a;
   PrintFormat("Sinyal NAS N1 BUY: 13-16 NY %.2f x ATR H1, SL %.2f (1,2 x ATR D1 %.2f), TP 1R", drop, sl, a);
   if(!NasTry(tradeN1, sl, "NAS N1", 1.0)) GlobalVariableDel(gv);
}
//--- NAS N2: at each UTC H4 close: close < EMA20(H4) - 2.2 x ATR14(H4) and yesterday's NY-day close > EMA200(D1) -> BUY, SL 2.5 x ATR14(H4)
datetime gn2_last = 0;
void N2Check()
{
   if(!gUseNas || !InpUseNasN2) return;
   datetime bar = iTime(NS, PERIOD_H1, 0);
   if(bar == 0 || bar == gn2_last) return;
   int off = UtcOffset(); long openUtc = (long)bar - off;
   if(openUtc % 14400 != 0) { gn2_last = bar; return; }                // only when a UTC H4 candle has just closed
   MqlRates h1[]; ArraySetAsSeries(h1, false);
   int nh = CopyRates(NS, PERIOD_H1, 0, 26000, h1); if(nh < 5000) return;
   gn2_last = bar;
   string gv = NxGv("n2", openUtc); if(GlobalVariableCheck(gv)) return;
   Bar h4[]; int n4 = BuildUtc(h1, nh, off, 14400, (datetime)openUtc, h4); if(n4 < 260) return;
   if((long)h4[n4 - 1].t + 14400 != openUtc) return;                    // the H4 candle that just closed must be complete
   double e20 = EmaLast(h4, n4, 20, H4_WIN), a4 = AtrLast(h4, n4, 14, ATR_WIN), c = h4[n4 - 1].c;
   if(!(a4 > 0 && c < e20 - 2.2 * a4)) return;
   Bar d[]; int nd = BuildNyD1(h1, nh, off, openUtc, d); if(nd < 220) return;
   double d200 = EmaLast(d, nd, 200, D1_WIN);
   if(!(d[nd - 1].c > d200)) { PrintFormat("NAS N2: lewati, D1 NY di bawah EMA200 (%.2f < %.2f).", d[nd - 1].c, d200); return; }
   GlobalVariableSet(gv, 1);
   double sl = SymbolInfoDouble(NS, SYMBOL_ASK) - 2.5 * a4;
   PrintFormat("Sinyal NAS N2 BUY: close H4 %.2f < EMA20 %.2f - 2,2 x ATR %.2f, SL %.2f, TP 1R", c, e20, a4, sl);
   NasTry(tradeN2, sl, "NAS N2", 1.0);                              // H4: no retry window (the backtest enters at the H4 open)
}

//====================================================================
// main
//====================================================================
bool CheckSymbol(string sym)
{
   if(!SymbolSelect(sym, true)) { Print("Simbol '", sym, "' tidak ada di broker ini. Cek nama simbol di Market Watch (klik kanan → Show All) lalu isi di pengaturan EA."); return false; }
   MqlRates r[]; CopyRates(sym, PERIOD_H1, 0, 26000, r);        // ask the terminal to load the history now
   CopyRates(sym, PERIOD_M15, 0, 200, r);
   return true;
}

void Status()
{
   if(MQLInfoInteger(MQL_TESTER)) return;
   double eq = AccountInfoDouble(ACCOUNT_EQUITY);
   string s = StringFormat("PROP EA v1.08 | risiko %.2f%% | v1 XAU %s · v1 Level %s (%s) | v1 NAS %s · IBS %s · N2 %s · N1 %s (%s, maks 1 posisi)\n", InpRiskPercent,
                           InpUseXau ? "ON" : "off", InpUseLvl ? (InpLvlSell ? "ON" : "BUY saja") : "off", XS, gUseNas ? "ON" : "off",
                           gUseNas && InpUseNasIbs ? "ON" : "off", gUseNas && InpUseNasN2 ? "ON" : "off", gUseNas && InpUseNasN1 ? "ON" : "off", NS);
   if(PropOn())
   {
      double tot = (eq - InpAccountSize) / InpAccountSize * 100.0, day = (eq - gDayRef) / InpAccountSize * 100.0;
      string st = gTargetHit ? "TARGET TERCAPAI — berhenti" : gMaxStop ? "REM RUGI TOTAL" : gDayStop ? "REM HARIAN (lanjut besok)" : "aktif";
      s += StringFormat("Akun %.0f | equity %.2f | total %+.2f%% (target %s, batas −%.1f%%) | hari ini %+.2f%% (batas −%.1f%%) | status: %s",
                        InpAccountSize, eq, tot, InpTargetPct > 0 ? StringFormat("+%.1f%%", InpTargetPct) : "mati", InpMaxLossPct, day, InpDailyLimitPct, st);
   }
   if(gHistWarn != "") s += "\n⚠ " + gHistWarn;
   Comment(s);
}

//--- the strategies need >= 5000 closed H1 candles of each symbol (checked every minute; shown on the chart)
datetime gHistAt = 0;
void HistCheck()
{
   if(TimeLocal() - gHistAt < 60) return;
   gHistAt = TimeLocal(); gHistWarn = "";
   int bx = (InpUseXau || InpUseLvl) ? Bars(XS, PERIOD_H1) : 99999, bn = gUseNas ? Bars(NS, PERIOD_H1) : 99999;
   if(bx < 5000) gHistWarn = StringFormat("riwayat H1 %s baru %d candle (butuh 5000): v1 XAU belum bisa trading. Tools > Options > Charts > Max bars in chart = Unlimited, buka chart %s H1 dan scroll ke kiri", XS, bx, XS);
   if(bn < 5000) gHistWarn += (gHistWarn != "" ? "\n⚠ " : "") + StringFormat("riwayat H1 %s baru %d candle (butuh 5000): v1 NAS belum bisa trading. Buka chart %s H1 dan scroll ke kiri", NS, bn, NS);
}

//--- send the account balance to the website (Trade page, Forex): every minute with open positions, else every 15 minutes, and after each close
datetime gBalAt = 0;
void PushBalance()
{
   if(TimeLocal() - gBalAt < (PositionsTotal() > 0 ? 60 : 900)) return;   // every minute while positions are open, else every 15 min
   gBalAt = TimeLocal();
   double bal = AccountInfoDouble(ACCOUNT_BALANCE), eq = AccountInfoDouble(ACCOUNT_EQUITY);
   double px = 0, pn = 0;   // floating P&L of our open positions per method (profit + swap)
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk == 0) continue;
      long mg = PositionGetInteger(POSITION_MAGIC);
      double v = PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
      if(mg == InpXauMagic || mg == InpLvlMagic) px += v; else if(IsNasMagic(mg)) pn += v;
   }
   Report(StringFormat("{\"key\":\"%s\",\"event\":\"balance\",\"source\":\"mt5\",\"wallet\":%.2f,\"upnl\":%.2f,\"pos\":{\"xau\":%.2f,\"nas\":%.2f}}", InpEaKey, bal / gMoneyDiv, (eq - bal) / gMoneyDiv, px / gMoneyDiv, pn / gMoneyDiv));
   PushCashflow();
}

//--- deposits / withdrawals (balance deals) of the last 30 days: recorded on the website, not counted as profit (website ignores duplicates)
void PushCashflow()
{
   if(!HistorySelect(TimeCurrent() - 30 * 86400, TimeCurrent() + 86400)) return;
   string items = ""; int n = 0;
   for(int i = HistoryDealsTotal() - 1; i >= 0 && n < 40; i--)
   {
      ulong d = HistoryDealGetTicket(i);
      long typ = HistoryDealGetInteger(d, DEAL_TYPE);
      if(typ != DEAL_TYPE_BALANCE && typ != DEAL_TYPE_CREDIT) continue;
      double amt = HistoryDealGetDouble(d, DEAL_PROFIT);
      if(amt == 0) continue;
      long at = (long)HistoryDealGetInteger(d, DEAL_TIME_MSC) - (long)(TimeTradeServer() - TimeGMT()) * 1000;   // server time -> UTC
      items += StringFormat("%s{\"id\":\"%I64u\",\"at\":%I64d,\"amount\":%.2f,\"asset\":\"%s\",\"type\":\"%s\"}", n ? "," : "", d, at, amt / gMoneyDiv,
                            gMoneyDiv > 1 ? "USD" : AccountInfoString(ACCOUNT_CURRENCY), typ == DEAL_TYPE_BALANCE ? "BALANCE" : "CREDIT");
      n++;
   }
   if(n) Report(StringFormat("{\"key\":\"%s\",\"event\":\"cashflow\",\"source\":\"mt5\",\"items\":[%s]}", InpEaKey, items));
}

//====================================================================
// v1.08: live price feed for the website (charts and floating in real time). Read-only data: the website never sends orders.
//====================================================================
datetime gFeedAt = 0, gBarsAt = 0;
int      gBarsTurn = 0;
string Px(double v, int dg) { return DoubleToString(v, dg); }
//--- last n closed+forming candles of a symbol / timeframe as [t(UTC s),o,h,l,c,v],...
string BarsJson(string sym, ENUM_TIMEFRAMES tf, int n)
{
   MqlRates r[]; ArraySetAsSeries(r, false);
   int got = CopyRates(sym, tf, 0, n, r);
   if(got <= 0) return "";
   int dg = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS), off = UtcOffset();
   string out = "";
   for(int i = 0; i < got; i++)
      out += (i ? "," : "") + StringFormat("[%I64d,%s,%s,%s,%s,%I64d]", (long)r[i].time - off, Px(r[i].open, dg), Px(r[i].high, dg), Px(r[i].low, dg), Px(r[i].close, dg), (long)r[i].tick_volume);
   return out;
}
string QuoteJson(string key, string sym)
{
   MqlTick t; if(!SymbolInfoTick(sym, t)) return "";
   int dg = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   return StringFormat("\"%s\":{\"s\":\"%s\",\"b\":%s,\"a\":%s,\"m\":[%s]}", key, sym, Px(t.bid, dg), Px(t.ask, dg), BarsJson(sym, PERIOD_M1, 3));
}
//--- every InpFeedSec seconds: bid/ask + last M1 candles of gold and Nasdaq, balance and floating
void PushQuotes()
{
   if(!InpPriceFeed || TimeLocal() - gFeedAt < MathMax(3, InpFeedSec)) return;
   gFeedAt = TimeLocal();
   string q = QuoteJson("xau", XS);
   if(gUseNas) { string n = QuoteJson("nas", NS); if(n != "") q += (q != "" ? "," : "") + n; }
   if(q == "") return;
   double bal = AccountInfoDouble(ACCOUNT_BALANCE), eq = AccountInfoDouble(ACCOUNT_EQUITY);
   double px = 0, pn = 0;   // floating P&L of our positions per method (profit + swap), like the balance report
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk == 0) continue;
      long mg = PositionGetInteger(POSITION_MAGIC);
      double v = PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
      if(mg == InpXauMagic || mg == InpLvlMagic) px += v; else if(IsNasMagic(mg)) pn += v;
   }
   Report(StringFormat("{\"key\":\"%s\",\"event\":\"quotes\",\"wallet\":%.2f,\"upnl\":%.2f,\"pos\":{\"xau\":%.2f,\"nas\":%.2f},\"q\":{%s}}", InpEaKey, bal / gMoneyDiv, (eq - bal) / gMoneyDiv, px / gMoneyDiv, pn / gMoneyDiv, q));
}
//--- every 30 s one symbol/timeframe history packet (M15, H1, H4, D1 of gold and Nasdaq in turn: all refreshed every few minutes)
void PushBars()
{
   if(!InpPriceFeed || TimeLocal() - gBarsAt < (gBarsTurn == 0 ? 0 : 30)) return;
   gBarsAt = TimeLocal();
   ENUM_TIMEFRAMES tfs[] = { PERIOD_M15, PERIOD_H1, PERIOD_H4, PERIOD_D1 };
   string names[] = { "15m", "1h", "4h", "1d" };
   int slots = gUseNas ? 8 : 4, k = gBarsTurn % slots; gBarsTurn++;
   string key = k < 4 ? "xau" : "nas", sym = k < 4 ? XS : NS;
   string b = BarsJson(sym, tfs[k % 4], 400);
   if(b == "") return;
   Report(StringFormat("{\"key\":\"%s\",\"event\":\"bars\",\"inst\":\"%s\",\"sym\":\"%s\",\"tf\":\"%s\",\"k\":[%s]}", InpEaKey, key, sym, names[k % 4], b));
}

void Run()
{
   PropUpdate();
   WeekendClose();
   PushBalance();
   HistCheck();
   if(InpUseXau && InpTrade) XauBreakeven();
   if(InpUseXau) XauCheck();
   if(InpUseLvl) LvlCheck();
   if(gUseNas) { NasCheck(); IbsCheck(); N2Check(); N1Check(); }
   Status();
   PushQuotes();   // v1.08: after the trading checks, so a slow website never delays an order
   PushBars();
}

int OnInit()
{
   XS = InpXauSymbol; NS = InpNasSymbol;
   if((InpUseXau || InpUseLvl) && !CheckSymbol(XS)) return INIT_PARAMETERS_INCORRECT;
   gUseNas = InpUseNas;
   if(gUseNas && !CheckSymbol(NS)) { gUseNas = false; Print("v1 NAS DIMATIKAN: simbol Nasdaq '", NS, "' tidak ada di akun ini (akun cent biasanya tanpa Nasdaq). Emas tetap jalan."); }
   string cur = AccountInfoString(ACCOUNT_CURRENCY); StringToUpper(cur);
   gMoneyDiv = (cur == "USC" || cur == "USX" || StringFind(cur, "CENT") >= 0) ? 100.0 : 1.0;
   if(gMoneyDiv > 1) PrintFormat("Akun CENT (%s): semua angka di MT5 dalam sen. Isi InpAccountSize dalam sen (contoh $200 = 20000). Laporan ke website dikirim dalam dolar.", AccountInfoString(ACCOUNT_CURRENCY));
   if(InpUseXau || InpUseLvl) LotCheck(XS, 10.0);
   if(gUseNas) LotCheck(NS, 100.0);
   tradeX.SetExpertMagicNumber(InpXauMagic); tradeX.SetDeviationInPoints(InpXauSlippagePts);
   tradeN.SetExpertMagicNumber(InpNasMagic); tradeN.SetDeviationInPoints(InpNasSlippagePts);
   tradeL.SetExpertMagicNumber(InpLvlMagic); tradeL.SetDeviationInPoints(InpXauSlippagePts);
   tradeI.SetExpertMagicNumber(InpIbsMagic); tradeI.SetDeviationInPoints(InpNasSlippagePts);
   tradeN2.SetExpertMagicNumber(InpN2Magic); tradeN2.SetDeviationInPoints(InpNasSlippagePts);
   tradeN1.SetExpertMagicNumber(InpN1Magic); tradeN1.SetDeviationInPoints(InpNasSlippagePts);
   if(InpUseXau) tradeX.SetTypeFillingBySymbol(XS);
   if(InpUseLvl) tradeL.SetTypeFillingBySymbol(XS);
   if(gUseNas) { tradeN.SetTypeFillingBySymbol(NS); tradeI.SetTypeFillingBySymbol(NS); tradeN2.SetTypeFillingBySymbol(NS); tradeN1.SetTypeFillingBySymbol(NS); }
   if(gUseNas && (InpUseNasIbs || InpUseNasN1 || InpUseNasN2))
   {   // the new NAS methods have wide stops: show the balance needed for the broker's minimum lot (else signals are skipped)
      MqlRates hh[]; ArraySetAsSeries(hh, false); int n0 = CopyRates(NS, PERIOD_H1, 0, 26000, hh);
      Bar dd[]; int nd0 = n0 > 0 ? BuildNyD1(hh, n0, UtcOffset(), (long)TimeTradeServer() - UtcOffset(), dd) : 0;
      double a0 = nd0 > 20 ? AtrLast(dd, nd0, 14, ATR_WIN) : 0;
      if(a0 > 0)
      {
         double per = LossPerLot(NS, 1.5 * a0) * SymbolInfoDouble(NS, SYMBOL_VOLUME_MIN), need = InpRiskPercent > 0 ? per / (InpRiskPercent / 100.0) : 0;
         PrintFormat("NAS IBS/N2/N1: SL lebar (IBS 1,5 x ATR D1 = %.1f poin). Lot minimum %.2f rugi %.2f di SL -> butuh saldo sekitar %.2f untuk risiko %.2f%%. Di bawah itu sinyal dilewati (lot di bawah minimum).",
                     1.5 * a0, SymbolInfoDouble(NS, SYMBOL_VOLUME_MIN), per / gMoneyDiv, need / gMoneyDiv, InpRiskPercent);
      }
      if(InpFridayCloseUtc >= 0) Print("Peringatan: InpFridayCloseUtc aktif (akun larang posisi akhir pekan). NAS IBS/N2/N1 dirancang boleh tahan akhir pekan; hasilnya bisa lebih jelek.");
   }
   if(PropOn()) gTargetHit = InpTargetPct > 0 && GlobalVariableCheck(PGv(StringFormat("target_%.0f", InpTargetPct)));
   if(PropOn() && GlobalVariableCheck(PGv("maxstop")))
   {
      double line = InpAccountSize * (1.0 - (InpMaxLossPct - InpBufferPct) / 100.0);
      if(AccountInfoDouble(ACCOUNT_EQUITY) > line + InpAccountSize * 0.05) GlobalVariableDel(PGv("maxstop"));   // topped up / new settings
      else { gMaxStop = true; PrintFormat("REM RUGI TOTAL masih aktif (equity %.2f, batas %.2f): EA tidak membuka posisi baru.", AccountInfoDouble(ACCOUNT_EQUITY), line); }
   }
   if(StringLen(InpEaKey) < 10) Print("Info: Kunci EA kosong — tidak ada laporan ke website/Telegram.");
   PrintFormat("PROP EA v1.08 aktif: v1 XAU %s, v1 Level %s (%s), v1 NAS %s + IBS %s / N2 %s / N1 %s (%s, maks 1 posisi NAS), risiko %.2f%%, akun %.0f, target %.1f%%, batas harian %.1f%%, total %.1f%%, buffer %.1f%%. Offset server-UTC %.1f jam.",
               InpUseXau ? "ON" : "off", InpUseLvl ? (InpLvlSell ? "ON" : "BUY saja") : "off", XS, gUseNas ? "ON" : "off", gUseNas && InpUseNasIbs ? "ON" : "off", gUseNas && InpUseNasN2 ? "ON" : "off", gUseNas && InpUseNasN1 ? "ON" : "off", NS, InpRiskPercent, InpAccountSize, InpTargetPct, InpDailyLimitPct, InpMaxLossPct, InpBufferPct, UtcOffset() / 3600.0);
   if(InpRiskFromBalance) PrintFormat("Risiko %.2f%% dari SALDO saat ini (sekarang %.2f = %.2f per trade); batas rugi tetap dari ukuran akun %.0f.", InpRiskPercent, AccountInfoDouble(ACCOUNT_BALANCE), AccountInfoDouble(ACCOUNT_BALANCE) * InpRiskPercent / 100.0, InpAccountSize);
   if(gTargetHit) Print("Target fase ini sudah pernah tercapai di akun ini — EA tidak membuka posisi baru. (Fase berikutnya: ganti InpTargetPct.)");
   EventSetTimer(5);
   return INIT_SUCCEEDED;
}
void OnDeinit(const int reason) { EventKillTimer(); Comment(""); }
void OnTick()  { Run(); }
void OnTimer() { Run(); }

void OnTradeTransaction(const MqlTradeTransaction &tx, const MqlTradeRequest &rq, const MqlTradeResult &rs)
{
   if(tx.type != TRADE_TRANSACTION_DEAL_ADD) return;
   if(!HistoryDealSelect(tx.deal)) return;
   long magic = HistoryDealGetInteger(tx.deal, DEAL_MAGIC);
   if(!IsOurs(magic)) return;
   string strat = magic == InpNasMagic ? ",\"strategy\":\"nas\"" : magic == InpLvlMagic ? ",\"strategy\":\"lvl\"" : magic == InpIbsMagic ? ",\"strategy\":\"ibs\""
                : magic == InpN2Magic ? ",\"strategy\":\"n2\"" : magic == InpN1Magic ? ",\"strategy\":\"n1\"" : "";
   long entry = HistoryDealGetInteger(tx.deal, DEAL_ENTRY);
   long pos = HistoryDealGetInteger(tx.deal, DEAL_POSITION_ID);
   long t = (long)HistoryDealGetInteger(tx.deal, DEAL_TIME) - UtcOffset();
   double price = HistoryDealGetDouble(tx.deal, DEAL_PRICE), vol = HistoryDealGetDouble(tx.deal, DEAL_VOLUME);
   long dtype = HistoryDealGetInteger(tx.deal, DEAL_TYPE);
   if(entry == DEAL_ENTRY_IN)
   {
      double sl = 0, tp = 0;
      if(PositionSelectByTicket(pos)) { sl = PositionGetDouble(POSITION_SL); tp = PositionGetDouble(POSITION_TP); }
      string side = dtype == DEAL_TYPE_BUY ? "BUY" : "SELL";
      Report(StringFormat("{\"key\":\"%s\"%s,\"event\":\"open\",\"ticket\":\"%I64d\",\"side\":\"%s\",\"price\":%.3f,\"sl\":%.3f,\"tp\":%.3f,\"lot\":%.2f,\"time\":%I64d}",
                          InpEaKey, strat, pos, side, price, sl, tp, vol, t));
   }
   else if(entry == DEAL_ENTRY_OUT || entry == DEAL_ENTRY_OUT_BY)
   {
      double profit = HistoryDealGetDouble(tx.deal, DEAL_PROFIT) + HistoryDealGetDouble(tx.deal, DEAL_SWAP) + HistoryDealGetDouble(tx.deal, DEAL_COMMISSION);
      if(HistorySelectByPosition(pos))
         for(int i = 0; i < HistoryDealsTotal(); i++)
         {
            ulong d = HistoryDealGetTicket(i);
            if(HistoryDealGetInteger(d, DEAL_ENTRY) == DEAL_ENTRY_IN) profit += HistoryDealGetDouble(d, DEAL_COMMISSION);
         }
      long why = HistoryDealGetInteger(tx.deal, DEAL_REASON);
      string reason = why == DEAL_REASON_TP ? "tp" : why == DEAL_REASON_SL ? "sl" : "manual";
      string side = dtype == DEAL_TYPE_SELL ? "BUY" : "SELL";
      gBalAt = 0;                                                     // new balance on the next timer
      Report(StringFormat("{\"key\":\"%s\"%s,\"event\":\"close\",\"ticket\":\"%I64d\",\"side\":\"%s\",\"price\":%.3f,\"profit\":%.2f,\"reason\":\"%s\",\"lot\":%.2f,\"time\":%I64d}",
                          InpEaKey, strat, pos, side, price, profit / gMoneyDiv, reason, vol, t));
   }
}
//+------------------------------------------------------------------+
