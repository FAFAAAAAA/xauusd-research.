#!/usr/bin/env python3
"""
Bot Binance USDⓈ-M Futures: IQBA = IFVG + SQZ + BIGB + ALTS (research 6 Dec 2026, 4 strategi maks 3 posisi per strategi).
Version 2026.12.06.2: equal risk per trade, default max 3 posisi per strategi (maks 10 bersamaan, semua bisa diatur di website).
Posisi lama dari versi sebelumnya tetap dipantau sampai tertutup sendiri di SL / TP.

IFVG  (SELL, journal key 'iv'), dicek tiap tutup H6 (00/06/12/18 UTC) di semua koin USDT likuid:
  Sinyal   = candle 24 jam bergulir (gabungan 4 candle H6) menutup di bawah zona Bullish FVG aktif (gap ≥ 0,25 × ATR14,
             usia ≤ 8 hari), close < EMA50 (24 jam), body merah (open − close) ≥ 0,8 × ATR14.
  SL       = close + max(fvg_high − close + 0,25 × ATR14, 1,0 × ATR14) (jarak 1%..12%) · TP = 2 × risiko · tutup paksa 10 hari.
  Urutan   = body / ATR terbesar duluan. Default maks 3 posisi (bisa diatur 0..10 di website).

SQZ   (SELL, journal key 'sq'), dicek tiap tutup H4 (00/04/08/12/16/20 UTC) di semua koin USDT likuid:
  Sinyal   = kompresi volatilitas H4 (ATR14 / ATR60 < 0,68 pada 1–2 candle sebelumnya), lalu candle H4 menutup di bawah
             low 20 candle sebelumnya dengan body merah ≥ 1,2 × ATR14.
  SL       = close + 1,5 × ATR14(H4) (jarak 1%..12%) · TP = 2 × risiko · tutup paksa 4 hari (96 jam).
  Urutan   = body / ATR terbesar duluan. Default maks 3 posisi (bisa diatur 0..6 di website).

BIGB  (BUY, journal key 'bh'), dicek tiap tutup H1:
  Pemicu   = BTCUSDT H1 close / H1 close 2 candle lalu − 1 ≥ 2,2% (cross pertama),
             BTC D1 close > EMA50(D1), BTC H1 close > EMA200(H1).
  Entry    = market BUY berurutan BTC ETH SOL BNB XRP DOGE · SL = close − 1,8 × ATR14(H1) (0,5%..10%) · TP = 2 × risiko ·
             tutup paksa 12 jam. Default maks 3 posisi (BTC, ETH, SOL; bisa diatur 0..6 di website).

ALTS  (SELL, journal key 'a2'), dicek tiap tutup H4 (00/04/08/12/16/20 UTC) di semua altcoin USDT likuid (kecuali BTC):
  Sinyal   = candle H4 tutup di bawah support pivot 5-bar (10 terakhir, tiap level dipakai sekali), D1 close < EMA50(D1),
             EMA100(H4) < EMA400(H4), body merah ≥ 1,5 × ATR14(H4), dan BTC tidak turun > 4% dalam 24 jam.
  SL       = close + 1,0 × ATR14(H4) (jarak 1%..15%) · TP = 2 × risiko · tutup paksa 21 hari.
  Urutan   = body / ATR terbesar duluan. Default maks 3 posisi (bisa diatur 0..6 di website).

Semua: risiko per trade sama (risk_percent / risk_usdt dari website), urutan prioritas IFVG → SQZ → BIGB → ALTS,
maks gross_r_max (default 10, bisa diatur 1..12) posisi terbuka bersamaan, maks 1 posisi per koin.
Backtest 155 koin Jan 2021 – Okt 2026 (biaya + slippage + funding nyata, maks 3/strat): ±27,7 trade/bln, PF 1,44,
Harsh 1,31, +436R, DD 24,4R, Calmar 3,06, 6/6 tahun hijau, 54/71 (76%) bulan hijau (bukan janji hasil live).

Remote settings (website Atur -> Kontrol bot, dicek tiap ~60 dtk): risiko, on/off & maks posisi IFVG / SQZ / BIGB / ALTS, maks bersamaan, rem, jeda.
  Website tidak pernah mengirim order; bot sendiri yang menerapkan setelan. Kosong di website = pakai snr_bot_config.json.

Runs on YOUR computer / VPS. Your API key stays in snr_bot_config.json on that machine (never send it to anyone).
Trading is risky; backtest results are not a promise.

Install:  pip install requests          Run:  python snr_bot.py          (Ctrl+C to stop; positions keep their SL/TP at Binance)
Background + autostart (Windows):   python snr_bot.py --install    start now and after every VPS restart (hidden)
                                    python snr_bot.py --status     last lines of the log
                                    python snr_bot.py --stop       stop the background bot (until --install again)
                                    python snr_bot.py --reset      resume after the loss-streak brake (max_loss_streak)
                                    python snr_bot.py --uninstall  stop and remove the autostart
                                    python snr_bot.py --test       send a test trade + message to the website journal / Telegram
                                    python snr_bot.py --sync [SOLUSDT ...] [strat=iv|sq|bh|a2]
                                        (bot stopped first) adopt open Binance positions the bot does not know (SL/TP from Binance) so their
                                        close is reported, and send the missed close reports of the listed coins (last 14 days) to the website
"""
import hashlib, hmac, json, logging, math, os, socket, subprocess, sys, time, urllib.parse
from datetime import datetime, timezone

try:
    import requests
except ImportError:
    sys.exit('Paket "requests" belum ada. Jalankan: pip install requests')

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIG_FILE = os.path.join(HERE, 'snr_bot_config.json')
STATE_FILE = os.path.join(HERE, 'snr_bot_state.json')
LOG_FILE = os.path.join(HERE, 'snr_bot.log')
STOP_FILE = os.path.join(HERE, 'stop.flag')
RESET_FILE = os.path.join(HERE, 'reset.flag')
BAT_FILE = os.path.join(HERE, 'start_bot.bat')
TASK = 'SNR Bot'
BOT_VERSION = '2026.12.06.2'
LOCK_PORT = 47219

DEFAULT_CONFIG = {
    "testnet": True,                 # true = demo-fapi.binance.com (uang mainan); false = akun asli
    "api_key": "",                   # isi sendiri, jangan dibagikan
    "api_secret": "",
    "dry_run": True,                 # true = hanya tulis sinyal ke log, tidak pasang order
    "risk_mode": "percent",          # "percent" = % dari saldo USDT, "usdt" = jumlah tetap (diatur dari website)
    "risk_percent": 1.0,             # risiko per trade (% saldo) bila risk_mode = percent
    "risk_usdt": 5.0,                # risiko per trade (USDT) bila risk_mode = usdt
    "iv_enabled": True,              # IFVG: SELL saat Bullish FVG 24j bergulir jebol di bawah EMA50 (cek tiap H6)
    "max_iv_positions": 3,           # maks posisi IFVG (default 3, bisa diatur 0..10 di website)
    "iv_risk_mult": 1.0,             # risiko IFVG = 1,0 x risiko per trade (sama semua strategi)
    "sq_enabled": True,              # SQZ: SELL saat kompresi volatilitas H4 pecah ke bawah low 20 candle
    "max_sq_positions": 3,           # maks posisi SQZ (default 3, bisa diatur 0..6 di website)
    "sq_risk_mult": 1.0,             # risiko SQZ = 1,0 x risiko per trade (sama semua strategi)
    "bh_enabled": True,              # BIGB: BTC naik >= 2,2% dalam 2 jam -> BUY koin besar, tutup paksa 12 jam
    "max_bh_positions": 3,           # maks posisi BIGB (default 3: BTC/ETH/SOL, bisa diatur 0..6 di website)
    "bh_risk_mult": 1.0,             # risiko BIGB = 1,0 x risiko per trade (sama semua strategi)
    "bh_coins": ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT"],
    "a2_enabled": True,              # ALTS: SELL altcoin saat support pivot H4 jebol dengan candle merah besar
    "max_a2_positions": 3,           # maks posisi ALTS (default 3, bisa diatur 0..6 di website)
    "a2_risk_mult": 1.0,             # risiko ALTS = 1,0 x risiko per trade (sama semua strategi)
    "gross_r_max": 10.0,             # maks posisi IFVG + SQZ + BIGB + ALTS terbuka bersamaan (default 10, bisa diatur 1..12 di website)
    "stop_balance_usdt": 0,          # rem: tidak buka posisi baru bila saldo Futures di bawah angka ini (0 = mati)
    "max_loss_streak": 20,           # rem kalah beruntun (backtest: maks 19 kalah beruntun); lanjut lagi: python snr_bot.py --reset
    "leverage": 5,                   # leverage tetap per koin (dipakai hanya bila leverage_auto = false)
    "leverage_auto": True,           # leverage per posisi = 0,5 / jarak SL (maks 20x): margin ≈ 2x risiko, likuidasi ±2x lebih jauh dari SL
    "margin_isolated": True,         # true = margin Isolated per posisi (lebih aman), false = Cross
    "daily_summary": True,           # ringkasan ke Telegram
    "summary_hours_kst": [8, 23],    # jam ringkasan (waktu Korea): 08:00 pagi dan 23:00 malam
    "exclude": [],                   # koin yang tidak mau ditradingkan
    "min_volume_usdt": 20000000,     # likuiditas: rata-rata volume 30 hari (USDT) minimal
    "report_url": "https://xauusd-research.vercel.app/api/ea/report",   # laporan ke jurnal website + Telegram ("" = mati)
    "report_key": ""                 # kunci EA dari website (Atur -> EA); sama dengan kunci EA MT5
}
PV, KEEP, RR, H4_LIMIT, D1_LIMIT = 5, 10, 2.0, 600, 400
ALT_BTC_DROP = 0.04
A2_BODY, A2_SLK, A2_SL_MIN, A2_SL_MAX, A2_H4_LONG, A2_HOURS = 1.5, 1.0, 0.010, 0.15, 1500, 504
IV_FVG_ATR, IV_AGE, IV_BODY, IV_SL_PAD, IV_SL_MIN, IV_SL_MAX, IV_HOURS, IV_H6_LIMIT = 0.25, 8, 0.8, 0.25, 0.010, 0.12, 240, 400
SQ_RATIO, SQ_LL, SQ_BODY, SQ_SLK, SQ_SL_MIN, SQ_SL_MAX, SQ_HOURS, SQ_H4_LIMIT = 0.68, 20, 1.2, 1.5, 0.010, 0.12, 96, 240
BH_TRIG, BH_SLK, BH_SL_MIN, BH_SL_MAX, BH_HOURS, BH_H1_LIMIT = 0.022, 1.8, 0.005, 0.10, 12, 1000
BH_COINS = ('BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT')
NOT_COINS = ('USDCUSDT', 'BTCDOMUSDT', 'FDUSDUSDT', 'USDPUSDT', 'TUSDUSDT', 'DEFIUSDT')
H1, H4, H6 = 3600, 4 * 3600, 6 * 3600
LINE = '━━━━━━━━━━━━'

# names of every part ever used (older positions still close under their own name in the journal)
STRAT_NAME = {'iv': 'IFVG', 'sq': 'SQZ', 'bh': 'BIGB', 'a2': 'ALTS', 'snr': 'ALT', 'btc': 'BIG', 'mb': 'MACD', 'lst': 'LISTING', 'z7': 'Z7', 'bz': 'BZ', 'v2s': 'V2B SELL', 'v2b': 'V2B BUY'}
EXPIRE_HOURS = {'iv': IV_HOURS, 'sq': SQ_HOURS, 'bh': BH_HOURS, 'a2': A2_HOURS}
PARTS = ('iv', 'sq', 'bh', 'a2')

log = logging.getLogger('snr')


def setup_log():
    log.setLevel(logging.INFO)
    fmt_ = logging.Formatter('%(asctime)s %(levelname)s %(message)s', '%Y-%m-%d %H:%M:%S')
    for h in (logging.StreamHandler(sys.stdout), logging.FileHandler(LOG_FILE, encoding='utf-8')):
        h.setFormatter(fmt_); log.addHandler(h)


def load_config():
    if not os.path.exists(CONFIG_FILE):
        with open(CONFIG_FILE, 'w', encoding='utf-8') as f: json.dump(DEFAULT_CONFIG, f, indent=2)
        sys.exit(f'File pengaturan dibuat: {CONFIG_FILE}\nIsi api_key, api_secret (dan report_key), lalu jalankan lagi.')
    with open(CONFIG_FILE, encoding='utf-8') as f: cfg = {**DEFAULT_CONFIG, **json.load(f)}
    if not cfg['dry_run'] and (not cfg['api_key'] or not cfg['api_secret']):
        sys.exit('api_key / api_secret kosong di snr_bot_config.json')
    return cfg


def load_state():
    try:
        with open(STATE_FILE, encoding='utf-8') as f: return json.load(f)
    except Exception:
        return {"positions": {}, "last_scan": 0}


def save_state(st):
    tmp = STATE_FILE + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f: json.dump(st, f, indent=2)
    os.replace(tmp, STATE_FILE)


class Binance:
    def __init__(self, cfg):
        self.base = 'https://demo-fapi.binance.com' if cfg['testnet'] else 'https://fapi.binance.com'
        self.key, self.secret = cfg['api_key'], cfg['api_secret'].encode()
        self.s = requests.Session()
        if self.key: self.s.headers['X-MBX-APIKEY'] = self.key
        self.offset = 0

    def sync_time(self):
        t = self.get('/fapi/v1/time')['serverTime']
        self.offset = t - int(time.time() * 1000)

    def _req(self, method, path, params=None, signed=False):
        params = dict(params or {})
        if signed:
            params['timestamp'] = int(time.time() * 1000) + self.offset
            params['recvWindow'] = 10000
            q = urllib.parse.urlencode(params)
            params['signature'] = hmac.new(self.secret, q.encode(), hashlib.sha256).hexdigest()
        for attempt in range(3):
            try:
                r = self.s.request(method, self.base + path, params=params, timeout=20)
            except requests.RequestException as e:
                log.warning('Koneksi gagal (%s %s): %s', method, path, e); time.sleep(2 + 3 * attempt); continue
            if r.status_code == 429 or r.status_code == 418:
                log.warning('Batas request Binance, tunggu 30 detik'); time.sleep(30); continue
            try: data = r.json()
            except ValueError: data = {'msg': r.text}
            if r.status_code >= 400:
                raise RuntimeError(f"Binance {method} {path}: {data.get('code')} {data.get('msg')}")
            return data
        raise RuntimeError(f'Binance {method} {path}: gagal setelah 3 kali')

    def get(self, path, params=None, signed=False): return self._req('GET', path, params, signed)
    def post(self, path, params=None): return self._req('POST', path, params, True)
    def delete(self, path, params=None): return self._req('DELETE', path, params, True)


# ---------- indicators ----------
def ema_series(v, n):
    a = 2 / (n + 1); e = v[0]; out = [e]
    for x in v[1:]: e = a * x + (1 - a) * e; out.append(e)
    return out


def ema_last(v, n):
    return ema_series(v, n)[-1]


def wilder(k, n):
    """Wilder ATR series (same as pandas ewm(alpha=1/n, adjust=False) of the true range, first TR = high - low)"""
    out = []; a = None
    for i in range(len(k)):
        hi, lo = k[i][2], k[i][3]; pc = k[i - 1][4] if i else k[0][4]
        tr = max(hi - lo, abs(hi - pc), abs(lo - pc)); a = tr if a is None else a + (tr - a) / n; out.append(a)
    return out


def roll24_from_h6(h6):
    """Aggregate closed 6h candles (oldest first) into rolling 24h candles aligned to the latest closed 6h bar."""
    n = len(h6)
    if n < 4: return []
    out = []
    for i in range(n % 4, n, 4):
        g = h6[i:i + 4]
        out.append([g[0][0], g[0][1], max(x[2] for x in g), min(x[3] for x in g), g[-1][4], sum(x[5] for x in g)])
    return out


def ifvg_signal(d24):
    """IFVG SELL on the LAST closed rolling-24h candle (aligned to 00/06/12/18 UTC).
    Tracks active Bullish/Bearish FVGs (gap >= 0.25 x ATR14, age <= 8 bars). Fires SELL when a Bullish FVG is inverted
    (close < fvg_lo) with close < EMA50 and bearish body >= 0.8 x ATR14. Returns (sl, close, fvg_lo, body_atr) or None."""
    n = len(d24)
    if n < 70: return None
    atr = wilder(d24, 14)
    e50 = ema_series([r[4] for r in d24], 50)
    fvgs = []
    hit = None
    for k in range(20, n):
        ak = atr[k]
        if ak > 0:
            if d24[k][3] > d24[k - 2][2] and (d24[k][3] - d24[k - 2][2]) >= IV_FVG_ATR * ak:
                fvgs.append([1, d24[k - 2][2], d24[k][3], k])
            elif d24[k][2] < d24[k - 2][3] and (d24[k - 2][3] - d24[k][2]) >= IV_FVG_ATR * ak:
                fvgs.append([-1, d24[k][2], d24[k - 2][3], k])
        if fvgs: fvgs = [z for z in fvgs if k - z[3] <= IV_AGE]
        if not fvgs or d24[k][4] <= 0 or k < 52: continue
        ck, ok_ = d24[k][4], d24[k][1]
        rem = []; fired = False
        for z in fvgs:
            zside, zlo, zhi, born = z
            if k == born: rem.append(z); continue
            if zside == 1 and ck < zlo:
                if not fired:
                    fired = True
                    if k == n - 1 and ak > 0 and ck < e50[k] and (ok_ - ck) >= IV_BODY * ak:
                        sd = max(zhi - ck + IV_SL_PAD * ak, 1.0 * ak)
                        if IV_SL_MIN <= sd / ck <= IV_SL_MAX:
                            hit = (ck + sd, ck, zlo, (ok_ - ck) / ak)
            elif zside == -1 and ck > zhi:
                pass
            else:
                rem.append(z)
        fvgs = rem
    return hit


def sqz_signal(h4):
    """SQZ (Q09 Base) SELL on the LAST closed H4 candle: volatility compression (ATR14/ATR60 < 0.68 on bar k-1 or k-2),
    close < prior 20-bar low, bearish body >= 1.2 x ATR14, SL = close + 1.5 x ATR14 (1%..12%).
    Returns (sl, close, ll20, body_atr) or None."""
    n = len(h4)
    if n < 150: return None
    a14 = wilder(h4, 14); a60 = wilder(h4, 60)
    k = n - 1; ak = a14[k]; ok_, ck = h4[k][1], h4[k][4]
    if not (ak > 0 and ck > 0): return None
    sq1 = a60[k - 1] > 0 and (a14[k - 1] / a60[k - 1]) < SQ_RATIO
    sq2 = a60[k - 2] > 0 and (a14[k - 2] / a60[k - 2]) < SQ_RATIO
    if not (sq1 or sq2): return None
    ll20 = min(h4[j][3] for j in range(k - SQ_LL, k))
    if not (ck < ll20 and (ok_ - ck) >= SQ_BODY * ak): return None
    sd = SQ_SLK * ak
    if not (SQ_SL_MIN <= sd / ck <= SQ_SL_MAX): return None
    return ck + sd, ck, ll20, (ok_ - ck) / ak


def snr_signal(h4):
    """h4: closed candles [open_time_s, o, h, l, c, quote_vol] oldest first. Returns (support, atr) if the LAST candle breaks a support."""
    n = len(h4)
    if n < 40: return None
    atr = -1.0
    for i in range(1, n):
        pc = h4[i - 1][4]; hi, lo = h4[i][2], h4[i][3]
        tr = max(hi - lo, abs(hi - pc), abs(lo - pc)); atr = tr if atr < 0 else atr + (tr - atr) / 14
    sup = []; hit = None
    for k in range(2 * PV, n):
        q = k - PV
        if all(h4[j][3] >= h4[q][3] for j in range(q - PV, q + PV + 1)):
            sup.append([h4[q][3], False])
            if len(sup) > KEEP: sup.pop(0)
        c, pc = h4[k][4], h4[k - 1][4]
        for lv in sup:
            if not lv[1] and c < lv[0] and pc >= lv[0]:
                lv[1] = True
                if k == n - 1 and hit is None: hit = lv[0]
    return (hit, atr) if hit is not None and atr > 0 else None


def a2_filter(h4):
    """ALTS filters on the LAST closed H4 candle (call only after snr_signal hit on the same candle). h4 = long history (1500).
    Bearish body >= 1.5 x ATR14(H4) (Wilder), EMA100(H4) < EMA400(H4), SL = close + A2_SLK (1.0) x ATR14 within 1%..15%.
    Returns (sl, body_atr) or None."""
    if len(h4) < 401: return None
    k = len(h4) - 1; o, c = h4[k][1], h4[k][4]
    a4 = wilder(h4, 14)[k]
    if not (a4 > 0 and c > 0 and (o - c) >= A2_BODY * a4): return None
    cl = [r[4] for r in h4]
    if not ema_last(cl, 100) < ema_last(cl, 400): return None
    sl = c + A2_SLK * a4
    if not (A2_SL_MIN <= (sl - c) / c <= A2_SL_MAX): return None
    return sl, (o - c) / a4


def bh_btc_trigger(h1, d1):
    """BIGB trigger on BTCUSDT for the LAST closed H1 candle: 2h return >= 2.2% (first cross), D1 close > EMA50(D1),
    H1 close > EMA200(H1). Returns the 2h return or None."""
    if len(h1) < 210 or len(d1) < 51: return None
    c = [r[4] for r in h1]
    r2, r2p = c[-1] / c[-3] - 1, c[-2] / c[-4] - 1
    if not (r2 >= BH_TRIG and r2p < BH_TRIG): return None
    d1c = [r[4] for r in d1]
    if not (d1c[-1] > ema_last(d1c, 50) and c[-1] > ema_last(c, 200)): return None
    return r2


def bh_coin_sl(h1):
    """BIGB per-coin stop: last closed H1 close - 1.8 x Wilder ATR14(H1), 0.5%..10% away. Returns (close, sl) or None."""
    if len(h1) < 30: return None
    c = h1[-1][4]; a1 = wilder(h1, 14)[-1]
    if not (c > 0 and a1 > 0): return None
    sl = c - BH_SLK * a1
    if not (BH_SL_MIN <= (c - sl) / c <= BH_SL_MAX): return None
    return c, sl


def strat_of(p):
    return p.get('strat') or ('btc' if p.get('side') == 'BUY' else 'snr')


def closed_klines(api, sym, interval, limit, now_s):
    rows = api.get('/fapi/v1/klines', {'symbol': sym, 'interval': interval, 'limit': limit})
    return [[int(r[0]) // 1000, float(r[1]), float(r[2]), float(r[3]), float(r[4]), float(r[7])] for r in rows if int(r[6]) // 1000 < now_s]


# ---------- helpers ----------
def step_floor(x, step):
    return math.floor(x / step + 1e-9) * step


def fmt(x, step):
    d = max(0, -int(math.floor(math.log10(step)))) if step < 1 else 0
    return f'{x:.{d}f}'


def usd(x):
    """1234.5 -> '1.234,50' (Indonesian style, for Telegram)"""
    s = f'{abs(x):,.2f}'.replace(',', '_').replace('.', ',').replace('_', '.')
    return ('−' if x < 0 else '') + s


def num(x):
    """1.0 -> '1', 0.75 -> '0,75' (Indonesian style, no trailing zeros)"""
    return f'{float(x):g}'.replace('.', ',')


def coin(sym):
    return sym.replace('USDT', '')


def report(cfg, payload):
    if not cfg['report_url'] or not cfg['report_key']: return False
    try:
        r = requests.post(cfg['report_url'], json={'key': cfg['report_key'], 'strategy': 'snr', **payload}, timeout=15)
        if r.status_code != 200: log.warning('Website menolak laporan: HTTP %s %s', r.status_code, r.text[:200]); return False
        return True
    except requests.RequestException as e:
        log.warning('Laporan ke website gagal: %s', e); return False


def notify(cfg, text, level='info'):
    """status message to Telegram through the website. First line = title, the rest = body (the website draws the layout)."""
    report(cfg, {'event': 'info', 'text': text, 'level': level})


def fetch_control(cfg, applied):
    """remote settings from the website (Atur -> Kontrol bot). Never orders."""
    if not cfg['report_url'] or not cfg['report_key']: return None
    try:
        r = requests.post(cfg['report_url'], json={'key': cfg['report_key'], 'strategy': 'snr', 'event': 'control', 'applied': applied}, timeout=15)
        if r.status_code != 200: return None
        c = r.json().get('control')
        return c if isinstance(c, dict) else None
    except (requests.RequestException, ValueError):
        return None


class Bot:
    def __init__(self, cfg):
        self.cfg, self.api, self.st = cfg, Binance(cfg), load_state()
        self.st.setdefault('positions', {})
        self.filters = {}
        self.base = {k: (list(v) if isinstance(v, list) else v) for k, v in ((k, cfg.get(k)) for k in self.REMOTE)}   # values from the config file
        self.paused = False; self.ctl_at = 0
        self.liq = {'day': -1, 'syms': []}

    def load_symbols(self):
        info = self.api.get('/fapi/v1/exchangeInfo')
        for s in info['symbols']:
            if s.get('contractType') != 'PERPETUAL' or s.get('quoteAsset') != 'USDT' or s.get('status') != 'TRADING': continue
            f = {x['filterType']: x for x in s['filters']}
            self.filters[s['symbol']] = {
                'tick': float(f['PRICE_FILTER']['tickSize']), 'step': float(f['MARKET_LOT_SIZE']['stepSize'] if 'MARKET_LOT_SIZE' in f else f['LOT_SIZE']['stepSize']),
                'minQty': float(f['MARKET_LOT_SIZE']['minQty'] if 'MARKET_LOT_SIZE' in f else f['LOT_SIZE']['minQty']),
                'maxQty': float(f['MARKET_LOT_SIZE']['maxQty'] if 'MARKET_LOT_SIZE' in f else f['LOT_SIZE']['maxQty']),
                'minNotional': float(f.get('MIN_NOTIONAL', {}).get('notional', 5))}
        ex = set(self.cfg['exclude'])
        self.all_coins = [x for x in self.filters if x not in ex and x not in NOT_COINS]
        self.liq['syms'] = [x for x in self.liq['syms'] if x in set(self.all_coins)]
        self.bh_coins = [x for x in (self.cfg.get('bh_coins') or BH_COINS) if x in self.filters and x not in ex]

    # ----- account -----
    def positions(self):
        if self.cfg['dry_run']: return {}
        try: rows = self.api.get('/fapi/v3/positionRisk', signed=True)
        except RuntimeError: rows = self.api.get('/fapi/v2/positionRisk', signed=True)
        if not isinstance(rows, list): raise RuntimeError(f'positionRisk: jawaban tidak terduga: {str(rows)[:200]}')
        return {r['symbol']: float(r['positionAmt']) for r in rows if float(r.get('positionAmt') or 0) != 0}

    def positions_mode_hedge(self):
        return bool(self.api.get('/fapi/v1/positionSide/dual', signed=True).get('dualSidePosition'))

    def balance(self):
        for b in self.api.get('/fapi/v2/balance', signed=True):
            if b['asset'] == 'USDT': return float(b['balance'])
        return 0.0

    def push_balance(self):
        """send the real Binance Futures balance to the website (Trade page shows it as the balance)"""
        if self.cfg['dry_run']: return
        try:
            a = self.api.get('/fapi/v2/account', signed=True)
            pos = {x['symbol']: round(float(x.get('unrealizedProfit') or 0), 4) for x in a.get('positions', []) if float(x.get('positionAmt') or 0) != 0}
            report(self.cfg, {'event': 'balance', 'wallet': round(float(a.get('totalWalletBalance') or 0), 4),
                              'upnl': round(float(a.get('totalUnrealizedProfit') or 0), 4), 'pos': pos, 'time': int(time.time())})
        except Exception as e: log.warning('saldo tidak terkirim ke website: %s', e)
        self.bal_pushed = time.time()
        self.push_cashflow()

    CF_TYPES = ('TRANSFER', 'INTERNAL_TRANSFER', 'STRATEGY_UMFUTURES_TRANSFER')
    def push_cashflow(self):
        """money moved in / out of the Futures wallet: sent to the website so it is recorded and NOT counted as profit or loss."""
        now = int(time.time() * 1000)
        since = int(self.st.get('cf_since') or now - 30 * 86_400_000)
        items = []
        try:
            for typ in self.CF_TYPES:
                t0 = since
                while t0 < now:
                    t1 = min(now, t0 + 7 * 86_400_000)
                    rows = self.api.get('/fapi/v1/income', {'incomeType': typ, 'startTime': t0, 'endTime': t1, 'limit': 1000}, signed=True) or []
                    for r in rows:
                        amt = float(r.get('income') or 0)
                        if amt: items.append({'id': f"{r.get('tranId')}:{r.get('incomeType')}:{r.get('asset')}", 'at': int(r['time']),
                                              'amount': round(amt, 6), 'asset': r.get('asset') or 'USDT', 'type': r.get('incomeType') or typ})
                    t0 = t1
        except Exception as e:
            log.warning('riwayat transfer tidak terbaca: %s', e); return
        for i in range(0, len(items), 40):
            if not report(self.cfg, {'event': 'cashflow', 'source': 'binance', 'items': items[i:i + 40]}): return   # retry next time
        for it in items: log.info('Transfer %s %+.2f %s tercatat', it['type'], it['amount'], it['asset'])
        self.st['cf_since'] = now - 60_000          # small overlap; the website ignores duplicates
        save_state(self.st)

    def risk_usdt(self):
        if self.cfg['risk_mode'] == 'usdt': return float(self.cfg['risk_usdt'])
        if self.cfg['dry_run'] and not self.cfg['api_key']: return 1000 * float(self.cfg['risk_percent']) / 100   # dry run without a key: pretend 1000 USDT
        return self.balance() * float(self.cfg['risk_percent']) / 100

    def risk_text(self):
        return f"${usd(float(self.cfg['risk_usdt']))}" if self.cfg['risk_mode'] == 'usdt' else f"{num(self.cfg['risk_percent'])}% saldo"

    # ----- coins -----
    def liquid_coins(self, now_s):
        """liquid USDT perpetual coins for IFVG & SQZ, refreshed once per UTC day: 30-day average quote volume >= min_volume_usdt"""
        day = now_s // 86400
        if self.liq.get('day') == day: return self.liq['syms']
        try: tick = {t['symbol']: float(t['quoteVolume']) for t in self.api.get('/fapi/v1/ticker/24hr')}
        except RuntimeError as e:
            log.warning('Daftar volume tidak terbaca (%s)', e); return self.liq['syms']
        mn = float(self.cfg['min_volume_usdt']); out = []
        for sym in [x for x in getattr(self, 'all_coins', []) if tick.get(x, 0) >= 0.25 * mn]:
            try:
                d1 = closed_klines(self.api, sym, '1d', 32, now_s)
                if len(d1) >= 20 and sum(r[5] for r in d1[-30:]) / min(30, len(d1)) >= mn: out.append(sym)
            except Exception as e:
                log.warning('%s: %s', sym, e)
            time.sleep(0.05)
        self.liq = {'day': day, 'syms': out}
        log.info('%d koin likuid hari ini (IFVG, SQZ & ALTS)', len(out))
        return out

    def btc_drop(self, now_s):
        """BTC change over the last 24 h at the H4 close that just happened; None when BTC cannot be read (filter not applied)."""
        try:
            h4 = closed_klines(self.api, 'BTCUSDT', '4h', 10, now_s)
            if len(h4) < 7 or now_s - (h4[-1][0] + H4) > 600: return None
            return h4[-1][4] / h4[-7][4] - 1
        except Exception as e:
            log.warning('BTC H4 tidak terbaca (%s): filter BTC ALTS tidak dipakai', e); return None

    # ----- signals -----
    def scan_iv(self, now_s):
        """IFVG at the H6 close that just happened (00/06/12/18 UTC). Rolling 24h from 6h klines, ranked by body/ATR."""
        if not self.cfg.get('iv_enabled') or int(self.cfg.get('max_iv_positions') or 0) <= 0: return []
        cands = []
        for sym in self.liquid_coins(now_s):
            try:
                h6 = closed_klines(self.api, sym, '6h', IV_H6_LIMIT, now_s)
                if not h6 or h6[-1][0] + H6 > now_s + 5 or now_s - (h6[-1][0] + H6) > 600: continue
                sig = ifvg_signal(roll24_from_h6(h6))
                if sig:
                    sl, close, zlo, sc = sig
                    cands.append((sc, sym, (sym, 'SELL', sl, close, zlo, 'iv')))
            except Exception as e:
                log.warning('IFVG %s: %s', sym, e)
            time.sleep(0.05)
        cands.sort(key=lambda x: (-x[0], x[1]))
        return [x[2] for x in cands]

    def scan_sq(self, now_s):
        """SQZ (Q09 Base) at the H4 close that just happened (00/04/08/12/16/20 UTC). Ranked by body/ATR."""
        if not self.cfg.get('sq_enabled') or int(self.cfg.get('max_sq_positions') or 0) <= 0: return []
        cands = []
        for sym in self.liquid_coins(now_s):
            try:
                h4 = closed_klines(self.api, sym, '4h', SQ_H4_LIMIT, now_s)
                if not h4 or h4[-1][0] + H4 > now_s + 5 or now_s - (h4[-1][0] + H4) > 600: continue
                sig = sqz_signal(h4)
                if sig:
                    sl, close, ll20, sc = sig
                    cands.append((sc, sym, (sym, 'SELL', sl, close, ll20, 'sq')))
            except Exception as e:
                log.warning('SQZ %s: %s', sym, e)
            time.sleep(0.05)
        cands.sort(key=lambda x: (-x[0], x[1]))
        return [x[2] for x in cands]

    def scan_a2(self, now_s):
        """ALTS at the H4 close that just happened (altcoins only, excludes BTCUSDT). Ranked by body/ATR."""
        if not self.cfg.get('a2_enabled') or int(self.cfg.get('max_a2_positions') or 0) <= 0: return []
        drop = self.btc_drop(now_s)
        if drop is not None and drop < -ALT_BTC_DROP:
            log.info('ALTS ditahan: BTC sudah turun %.1f%% dalam 24 jam', drop * 100); return []
        cands = []
        for sym in self.liquid_coins(now_s):
            if sym == 'BTCUSDT': continue
            try:
                d1 = closed_klines(self.api, sym, '1d', D1_LIMIT, now_s)
                if len(d1) < 60: continue
                closes = [r[4] for r in d1]
                if not closes[-1] < ema_last(closes, 50): continue
                h4 = closed_klines(self.api, sym, '4h', H4_LIMIT + 1, now_s)[-H4_LIMIT:]
                if not h4 or h4[-1][0] + H4 > now_s + 5 or now_s - (h4[-1][0] + H4) > 600: continue
                s = snr_signal(h4)
                if not s or not (h4[-1][1] - h4[-1][4]) >= 0.9 * A2_BODY * s[1]: continue
                long = closed_klines(self.api, sym, '4h', A2_H4_LONG, now_s)
                if not long or long[-1][0] != h4[-1][0]: continue
                f = a2_filter(long)
                if f: cands.append((f[1], sym, (sym, 'SELL', f[0], long[-1][4], s[0], 'a2')))
            except Exception as e:
                log.warning('ALTS %s: %s', sym, e)
            time.sleep(0.05)
        cands.sort(key=lambda x: (-x[0], x[1]))
        return [x[2] for x in cands]

    def scan_bh(self, now_s):
        """BIGB at the H1 close that just happened: BTC trigger, then coins in market-cap priority order (BTC, ETH, SOL, ...)."""
        coins = getattr(self, 'bh_coins', [])
        if not coins or not self.cfg.get('bh_enabled') or int(self.cfg.get('max_bh_positions') or 0) <= 0: return []
        try:
            h1 = closed_klines(self.api, 'BTCUSDT', '1h', BH_H1_LIMIT, now_s)
            if not h1 or h1[-1][0] + H1 > now_s + 5 or now_s - (h1[-1][0] + H1) > 600: return []
            d1 = closed_klines(self.api, 'BTCUSDT', '1d', D1_LIMIT, now_s)
            r2 = bh_btc_trigger(h1, d1)
        except Exception as e:
            log.warning('BIGB BTC: %s', e); return []
        if r2 is None: return []
        log.info('BIGB: BTC naik %.2f%% dalam 2 jam, cek %s', r2 * 100, ', '.join(coins))
        sigs = []
        for sym in coins:                                          # priority order: BTC, ETH, SOL, BNB, XRP, DOGE
            try:
                c1 = closed_klines(self.api, sym, '1h', 500, now_s)
                if not c1 or c1[-1][0] != h1[-1][0]: continue
                cs = bh_coin_sl(c1)
                if cs: sigs.append((sym, 'BUY', cs[1], cs[0], round(r2 * 100, 2), 'bh'))
            except Exception as e:
                log.warning('BIGB %s: %s', sym, e)
            time.sleep(0.05)
        return sigs

    def open_signals(self, sigs):
        """open the signals of one check within the per-part caps, the total cap and the brakes"""
        sigs = [x for p in PARTS for x in sigs if x[5] == p]       # tier priority: IFVG -> SQZ -> BIGB
        if not sigs: return
        live = self.positions()
        own = self.st['positions']
        busy = set(own) | {s for s, a in live.items() if a != 0}
        n_side = {g: {k for k, v in own.items() if strat_of(v) == g} for g in PARTS}
        cap = {p: int(self.cfg.get(f'max_{p}_positions') or 0) if self.cfg.get(f'{p}_enabled') else 0 for p in PARTS}
        gross_max = float(self.cfg.get('gross_r_max') or 0)
        gross = sum(float(v.get('w', 1.0)) for v in own.values() if strat_of(v) in PARTS)
        stop = float(self.cfg.get('stop_balance_usdt') or 0)
        if stop > 0 and not self.cfg['dry_run']:
            bal = self.balance()
            if bal >= stop: self.st['brake_sent'] = 0
            if bal < stop:
                log.error('REM SALDO: saldo %.2f USDT di bawah %.2f, %d sinyal dilewati', bal, stop, len(sigs))
                if not self.st.get('brake_sent'):
                    notify(self.cfg, f'🛑 Rem saldo aktif\nSaldo ${usd(bal)} di bawah batas ${usd(stop)}.\nBot tidak membuka posisi baru. Posisi terbuka tetap jalan.', 'error')
                    self.st['brake_sent'] = 1
                return
        if self.paused:
            log.info('JEDA dari website: %d sinyal dilewati.', len(sigs)); return
        mx = int(self.cfg.get('max_loss_streak') or 0)
        if mx > 0 and self.st.get('loss_streak', 0) >= mx:
            log.error('REM KALAH BERUNTUN aktif (%d SL berturut-turut): %d sinyal dilewati. Lanjut: python snr_bot.py --reset', self.st['loss_streak'], len(sigs)); return
        for sym, side, sl, close, level, strat in sigs:
            if sym in busy: continue
            nm = STRAT_NAME[strat]
            if not self.cfg['dry_run'] and len(n_side[strat]) >= cap[strat]:
                log.info('Sinyal %s %s %s dilewati: sudah %d posisi %s', nm, side, sym, len(n_side[strat]), nm); continue
            w = float(self.cfg.get(f'{strat}_risk_mult') or 0)
            if not w > 0: continue
            if not self.cfg['dry_run'] and gross_max > 0 and gross + w > gross_max + 1e-9:
                log.info('Sinyal %s %s %s dilewati: sudah %.0f posisi terbuka (maks %.0f)', nm, side, sym, gross, gross_max); continue
            why = f'FVG naik {level} jebol' if strat == 'iv' else f'squeeze H4 jebol low {level}' if strat == 'sq' else f'support {level} jebol' if strat == 'a2' else f'BTC +{level}% dalam 2 jam'
            log.info('Sinyal %s %s %s: close %s, %s', nm, side, sym, close, why)
            try: ok = self.open_pos(sym, side, sl, close, strat, w)
            except RuntimeError as e: log.error('%s: order gagal: %s', sym, e); ok = False
            busy.add(sym); n_side[strat].add(sym)
            if ok: gross += w

    def open_pos(self, sym, side, sl, close, strat, w=1.0):
        """market order, then SL and TP (RR 1:2) as Binance algo orders (closePosition). Returns True when open with SL/TP."""
        f = self.filters[sym]
        s = 1 if side == 'BUY' else -1; ex = 'SELL' if side == 'BUY' else 'BUY'
        if not s * (close - sl) > 0: log.warning('%s: SL %.8f di sisi yang salah dari harga %.8f, dilewati', sym, sl, close); return False
        risk = self.risk_usdt() * w
        qty = step_floor(risk / (s * (close - sl)), f['step'])
        qty = min(qty, f['maxQty'])
        if qty < f['minQty'] or qty * close < f['minNotional']:
            log.info('%s: jumlah %.8f di bawah minimum Binance untuk risiko %.2f USDT, dilewati', sym, qty, risk); return False
        if self.cfg['dry_run']:
            log.info('[DRY RUN] %s %s qty %s ~%s SL %s TP %s', side, sym, fmt(qty, f['step']), close, fmt(sl, f['tick']), fmt(close + s * RR * s * (close - sl), f['tick'])); return False
        if self.cfg.get('margin_isolated', True):
            try: self.api.post('/fapi/v1/marginType', {'symbol': sym, 'marginType': 'ISOLATED'})
            except RuntimeError as e:
                if '-4046' not in str(e): log.warning('%s: margin isolated: %s', sym, e)   # -4046 = already isolated
        # leverage only sets the margin; the risk comes from the SL distance. Auto: liquidation ≈ 2x further than the SL, margin ≈ 2x the risk.
        if self.cfg.get('leverage_auto', True):
            lev = int(max(2, min(20, 0.5 / (s * (close - sl) / close))))
            tries = [lev] + [x for x in (10, 5, 3, 2) if x < lev]
        else: tries = [int(self.cfg['leverage'])]
        for lv in tries:
            try: self.api.post('/fapi/v1/leverage', {'symbol': sym, 'leverage': lv}); break
            except RuntimeError as e: log.warning('%s: leverage %dx: %s', sym, lv, e)
        o = self.api.post('/fapi/v1/order', {'symbol': sym, 'side': side, 'type': 'MARKET', 'quantity': fmt(qty, f['step']), 'newOrderRespType': 'RESULT'})
        entry = float(o.get('avgPrice') or 0)
        filled = float(o.get('executedQty') or 0)
        for _ in range(5):                                   # the market order answer can come before the fill: ask again for the real fill price
            if entry > 0 and filled > 0: break
            time.sleep(0.4)
            try:
                q = self.api.get('/fapi/v1/order', {'symbol': sym, 'orderId': o.get('orderId')}, signed=True)
                entry = float(q.get('avgPrice') or 0); filled = float(q.get('executedQty') or 0)
            except RuntimeError as e: log.warning('%s: status order tidak terbaca: %s', sym, e)
        if not entry > 0: log.warning('%s: harga isi tidak terbaca, memakai harga close %.8f', sym, close); entry = close
        if not filled > 0: filled = qty
        if not s * (entry - sl) > 0:
            log.warning('%s: harga isi %.8f sudah melewati SL %.8f, posisi ditutup lagi', sym, entry, sl); self.close_now(sym, filled, side); return False
        # risk was sized on the signal close; if the real fill is further from the SL, buy back the excess so the loss at SL stays ≈ the planned risk
        want = step_floor(risk / (s * (entry - sl)), f['step']); trim_id = None
        if filled - want >= f['minQty'] and filled * s * (entry - sl) > 1.05 * risk:
            try:
                trim_id = self.api.post('/fapi/v1/order', {'symbol': sym, 'side': ex, 'type': 'MARKET', 'quantity': fmt(filled - want, f['step']), 'reduceOnly': 'true'}).get('orderId')
                log.info('%s: harga isi %.8f (sinyal %.8f), jumlah dikurangi %s -> %s supaya rugi di SL tetap ±%.2f USDT', sym, entry, close, fmt(filled, f['step']), fmt(want, f['step']), risk)
                filled = want
            except RuntimeError as e: log.warning('%s: gagal mengurangi jumlah: %s', sym, e)
        tp = entry + s * RR * s * (entry - sl)
        if s < 0: sl_r = math.ceil(sl / f['tick'] - 1e-9) * f['tick']; tp_r = math.floor(tp / f['tick'] + 1e-9) * f['tick']
        else: sl_r = math.floor(sl / f['tick'] + 1e-9) * f['tick']; tp_r = math.ceil(tp / f['tick'] - 1e-9) * f['tick']
        try:
            a = self.api.post('/fapi/v1/algoOrder', {'algoType': 'CONDITIONAL', 'symbol': sym, 'side': ex, 'type': 'STOP_MARKET', 'triggerPrice': fmt(sl_r, f['tick']),
                                                     'closePosition': 'true', 'workingType': 'CONTRACT_PRICE'})
            b = self.api.post('/fapi/v1/algoOrder', {'algoType': 'CONDITIONAL', 'symbol': sym, 'side': ex, 'type': 'TAKE_PROFIT_MARKET', 'triggerPrice': fmt(tp_r, f['tick']),
                                                     'closePosition': 'true', 'workingType': 'CONTRACT_PRICE'})
        except RuntimeError as e:
            log.error('%s: SL/TP gagal dipasang (%s), posisi ditutup demi keamanan', sym, e)
            notify(self.cfg, f'⚠️ {coin(sym)}: SL/TP gagal dipasang\n{e}\nPosisi langsung ditutup demi keamanan. Cek app Binance.', 'error')
            self.close_now(sym, filled, side); return False
        t = int(time.time())
        ticket = f"{sym}-{o['orderId']}"
        self.st['positions'][sym] = {'ticket': ticket, 'side': side, 'strat': strat, 'entry': entry, 'sl': sl_r, 'tp': tp_r, 'qty': filled, 'opened': t,
                                     'trim_id': trim_id, 'sl_id': a.get('algoId'), 'tp_id': b.get('algoId'), 'w': w,
                                     'expire': t + 3600 * EXPIRE_HOURS.get(strat, BH_HOURS)}
        save_state(self.st)
        log.info('%s %s %s qty %s @ %s | SL %s | TP %s', STRAT_NAME[strat], side, sym, filled, entry, fmt(sl_r, f['tick']), fmt(tp_r, f['tick']))
        report(self.cfg, {'event': 'open', 'strategy': strat, 'ticket': ticket, 'symbol': sym, 'side': side, 'price': entry, 'sl': sl_r, 'tp': tp_r, 'lot': filled, 'time': t})
        return True

    def close_now(self, sym, qty, side='SELL'):
        try: self.api.post('/fapi/v1/order', {'symbol': sym, 'side': 'SELL' if side == 'BUY' else 'BUY', 'type': 'MARKET', 'quantity': fmt(qty, self.filters[sym]['step']), 'reduceOnly': 'true'})
        except RuntimeError as e:
            log.error('%s: GAGAL menutup posisi, tutup manual di Binance! (%s)', sym, e)
            notify(self.cfg, f'🚨 {coin(sym)}: GAGAL menutup posisi\n{e}\nTutup manual di app Binance sekarang.', 'error')

    # ----- every loop: time-stops, and positions that closed at TP/SL -----
    def manage(self):
        if self.cfg['dry_run'] or not self.st['positions']: return
        try: live = self.positions()
        except RuntimeError as e:
            log.warning('Posisi tidak terbaca (%s): cek ulang nanti, tidak ada yang diubah.', e); return
        for sym, p in list(self.st['positions'].items()):
            side = p.get('side', 'SELL'); ex = 'SELL' if side == 'BUY' else 'BUY'
            if (live.get(sym, 0) > 0) if side == 'BUY' else (live.get(sym, 0) < 0):                                # still open
                p.pop('miss', None)
                if p.get('expire') and time.time() >= p['expire'] and time.time() - p.get('time_close_at', 0) > 120:
                    log.info('%s: batas waktu %s tercapai (%d jam), posisi ditutup di harga pasar', sym, STRAT_NAME.get(strat_of(p), ''), (p['expire'] - p['opened']) // 3600)
                    p['time_close_at'] = int(time.time()); save_state(self.st)
                    self.close_now(sym, abs(live[sym]), side)          # booked as a close on the next check (SL/TP cancelled there)
                continue
            # The position is not in the list. Do NOT touch anything until the close is CONFIRMED by closing trades
            # (8 Nov 2026: an empty/partial positionRisk answer made the bot cancel the SL/TP of a position that was still open).
            p['miss'] = p.get('miss', 0) + 1
            # Binance returns at most 7 days from startTime: for a position older than ~7 days read the last 7 days (the closing fills are there)
            t_from = max(p['opened'] * 1000 - 60000, int(time.time() * 1000) - 7 * 86_400_000 + 60000)
            try: trades = self.api.get('/fapi/v1/userTrades', {'symbol': sym, 'startTime': t_from}, signed=True)
            except RuntimeError as e:
                log.warning('%s: riwayat trade tidak terbaca (%s), cek ulang nanti.', sym, e); save_state(self.st); continue
            closes = [x for x in trades if x['side'] == ex and x.get('orderId') != p.get('trim_id')]   # closing fills (not the size trim right after entry)
            entries = [x for x in trades if x['side'] == side]
            if entries:                                              # real average entry (Binance "Harga Masuk Rata-Rata")
                qs = sum(float(x['qty']) for x in entries)
                if qs > 0: p['entry'] = sum(float(x['price']) * float(x['qty']) for x in entries) / qs
            if sum(float(x['qty']) for x in closes) < 0.99 * float(p['qty']):
                if p['miss'] in (3, 60):
                    log.error('%s: posisi tidak terlihat tapi tidak ada transaksi penutupan, dianggap MASIH TERBUKA (SL/TP tidak disentuh).', sym)
                    notify(self.cfg, f'⚠️ {coin(sym)}: posisi tidak terlihat\nBelum ada transaksi penutupan, jadi bot menganggap posisi masih terbuka (SL/TP tidak disentuh). Tolong cek di app Binance.', 'error')
                save_state(self.st); continue
            try: self.api.delete('/fapi/v1/algoOpenOrders', {'symbol': sym})   # closed for sure: cancel the other TP/SL
            except RuntimeError: pass
            pnl, exit_px, reason = 0.0, None, 'manual'
            try:
                pnl = sum(float(x['realizedPnl']) - float(x['commission']) for x in trades if x['commissionAsset'] == 'USDT')
                if closes:
                    q = sum(float(x['qty']) for x in closes); exit_px = sum(float(x['price']) * float(x['qty']) for x in closes) / q
                inc = self.api.get('/fapi/v1/income', {'symbol': sym, 'incomeType': 'FUNDING_FEE', 'startTime': p['opened'] * 1000}, signed=True)
                pnl += sum(float(x['income']) for x in inc)
            except RuntimeError as e:
                log.warning('%s: hasil trade tidak terbaca: %s', sym, e)
            if p.get('trail'):                                             # very old trailing BIG position: profit decides TP / SL
                reason = 'tp' if pnl > 0 else 'sl'
            elif exit_px is not None:
                r1 = abs(p['sl'] - p['entry'])                             # 1R in price
                reason = 'tp' if abs(exit_px - p['tp']) <= 0.25 * r1 else 'sl' if abs(exit_px - p['sl']) <= 0.25 * r1 else 'manual'
            if reason == 'manual' and p.get('time_close_at'): reason = 'time'
            log.info('Posisi %s ditutup (%s) | hasil %.2f USDT', sym, reason.upper(), pnl)
            self.bal_pushed = 0                                   # send the new balance on the next loop
            report(self.cfg, {'event': 'close', 'strategy': strat_of(p), 'ticket': p['ticket'], 'symbol': sym, 'side': side, 'price': exit_px or p['entry'], 'profit': round(pnl, 2),
                              'reason': reason, 'lot': p['qty'], 'entry': p['entry'], 'sl': p.get('sl0', p['sl']), 'tp': p['tp'], 'trail': bool(p.get('trail')),
                              'time': int(max(float(x['time']) for x in closes) / 1000) if closes else int(time.time())})
            cl = self.st.setdefault('closed', []); cl.append([int(time.time()), round(pnl, 4), reason]); del cl[:-300]
            if reason == 'sl': self.st['loss_streak'] = self.st.get('loss_streak', 0) + 1
            elif reason == 'tp': self.st['loss_streak'] = 0                     # manual / time-stop: streak unchanged
            mx = int(self.cfg.get('max_loss_streak') or 0)
            if mx > 0 and reason == 'sl' and self.st['loss_streak'] == mx:
                log.error('REM KALAH BERUNTUN: %d kali SL berturut-turut, tidak membuka posisi baru. Lanjut: python snr_bot.py --reset', mx)
                notify(self.cfg, f'🛑 Rem kalah beruntun aktif\n{mx} kali SL berturut-turut. Bot tidak membuka posisi baru; posisi terbuka tetap jalan.\nLanjut: tombol Nol-kan di website atau python snr_bot.py --reset', 'error')
            del self.st['positions'][sym]; save_state(self.st)

    def summary(self):
        """status message at the hours in summary_hours_kst (Korea time, UTC+9): balance, result since the last summary, open positions"""
        if not self.cfg.get('daily_summary', True) or self.cfg['dry_run']: return
        kst = datetime.fromtimestamp(time.time() + 9 * 3600, timezone.utc)
        if kst.hour not in [int(h) for h in self.cfg.get('summary_hours_kst', [8, 23])]: return
        key = kst.strftime('%Y-%m-%d %H')
        if self.st.get('last_summary') == key: return
        since = self.st.get('last_summary_ts', int(time.time()) - 86400)
        self.st['last_summary'] = key; self.st['last_summary_ts'] = int(time.time()); save_state(self.st)
        try: bal = self.balance()
        except RuntimeError: bal = float('nan')
        done = [c for c in self.st.get('closed', []) if c[0] > since]
        res = sum(c[1] for c in done); tp = sum(1 for c in done if c[2] == 'tp'); sl = sum(1 for c in done if c[2] == 'sl')
        other = len(done) - tp - sl
        pos = self.st['positions']
        lines = [f"📊 Ringkasan {kst.strftime('%H:%M')} (waktu Korea)", f'Saldo     ${usd(bal)}',
                 f"Hasil     {'+' if res >= 0 else ''}${usd(res)} · {len(done)} trade (TP {tp} · SL {sl}{f' · lain {other}' if other else ''})" if done else 'Hasil     belum ada trade selesai',
                 f'Terbuka   {len(pos)} posisi' if pos else 'Terbuka   tidak ada']
        for k, v in list(pos.items())[:10]:
            lines.append(f"  • {coin(k)} {v.get('side', 'SELL')} · {STRAT_NAME.get(strat_of(v), '')}")
        mx = int(self.cfg.get('max_loss_streak') or 0); ls = self.st.get('loss_streak', 0)
        lines.append(f'Kalah beruntun  {ls}' + (f' / {mx}' + ('  🛑 REM AKTIF' if ls >= mx else '') if mx > 0 else ''))
        if self.paused: lines.append('⏸ Dijeda dari website')
        notify(self.cfg, '\n'.join(lines))

    REMOTE = {'risk_mode': ('mode',), 'risk_percent': ('num', 0.1, 5, 1), 'risk_usdt': ('num', 0.5, 500, 2),
              'iv_enabled': ('bool',), 'max_iv_positions': ('num', 0, 10, 0),
              'sq_enabled': ('bool',), 'max_sq_positions': ('num', 0, 6, 0),
              'bh_enabled': ('bool',), 'max_bh_positions': ('num', 0, 6, 0),
              'a2_enabled': ('bool',), 'max_a2_positions': ('num', 0, 6, 0),
              'gross_r_max': ('num', 1, 12, 0),
              'stop_balance_usdt': ('num', 0, 100000, 0), 'max_loss_streak': ('num', 0, 30, 0),
              'leverage_auto': ('bool',), 'leverage': ('num', 1, 20, 0), 'margin_isolated': ('bool',), 'daily_summary': ('bool',),
              'summary_hours_kst': ('hours',), 'exclude': ('syms',)}
    LABEL = {'risk_mode': 'Cara risiko', 'risk_percent': 'Risiko', 'risk_usdt': 'Risiko USD',
             'iv_enabled': 'IFVG', 'max_iv_positions': 'Maks IFVG',
             'sq_enabled': 'SQZ', 'max_sq_positions': 'Maks SQZ',
             'bh_enabled': 'BIGB', 'max_bh_positions': 'Maks BIGB',
             'a2_enabled': 'ALTS', 'max_a2_positions': 'Maks ALTS',
             'gross_r_max': 'Maks bersamaan',
             'stop_balance_usdt': 'Rem saldo', 'max_loss_streak': 'Rem kalah beruntun',
             'leverage_auto': 'Leverage otomatis', 'leverage': 'Leverage', 'margin_isolated': 'Margin isolated', 'daily_summary': 'Ringkasan',
             'summary_hours_kst': 'Jam ringkasan', 'exclude': 'Koin dikecualikan'}

    @staticmethod
    def remote_val(spec, v):
        if v is None: return None
        t = spec[0]
        if t == 'num':
            try: x = float(v)
            except (TypeError, ValueError): return None
            if not math.isfinite(x): return None
            x = round(min(spec[2], max(spec[1], x)), spec[3])
            return int(x) if spec[3] == 0 else x
        if t == 'bool': return v if isinstance(v, bool) else None
        if t == 'mode': return v if v in ('percent', 'usdt') else None
        if t == 'hours':
            if not isinstance(v, list): return None
            return sorted({int(h) for h in v if isinstance(h, (int, float)) and 0 <= h <= 23})[:6]
        if t == 'syms':
            if not isinstance(v, list): return None
            out = []
            for x in v:
                x = str(x).upper().strip()
                if 6 <= len(x) <= 24 and x.endswith('USDT') and x.isalnum() and x not in out: out.append(x)
            return out[:40]
        return None

    def applied(self):
        cfg = {k: self.cfg.get(k) for k in self.REMOTE}
        return {'cfg': cfg, 'paused': self.paused, 'lossStreak': int(self.st.get('loss_streak', 0)), 'version': BOT_VERSION}

    @staticmethod
    def show(k, v):
        if isinstance(v, bool): return 'nyala' if v else 'mati'
        if isinstance(v, list): return ', '.join(coin(str(x)) if k == 'exclude' else f'{int(x):02d}:00' for x in v) or 'tidak ada'
        if k == 'risk_percent': return f'{num(v)}%'
        if k in ('risk_usdt', 'stop_balance_usdt'): return f'${usd(float(v))}'
        if k == 'risk_mode': return '% saldo' if v == 'percent' else 'USD tetap'
        return str(v)

    def control(self, quiet=False):
        """apply the remote settings from the website (Atur -> Kontrol bot); anything not set there = snr_bot_config.json.
        API keys, testnet, dry_run and the report key are never changed from the website."""
        self.ctl_at = time.time()
        c = fetch_control(self.cfg, self.applied())
        if c is None: return
        remote = c.get('set') if isinstance(c.get('set'), dict) else {}
        changes, reload = [], False
        for k, spec in self.REMOTE.items():
            v = self.remote_val(spec, remote.get(k))
            want = self.base[k] if v is None else v
            if want != self.cfg.get(k):
                self.cfg[k] = want
                changes.append(f'{self.LABEL[k]}: {self.show(k, want)}')
                if k in ('exclude', 'iv_enabled', 'sq_enabled', 'bh_enabled', 'a2_enabled'): reload = True
        paused = c.get('paused') is True
        if paused != self.paused:
            self.paused = paused
            changes.append('⏸ Jeda: tidak buka posisi baru (posisi terbuka tetap jalan)' if paused else '▶️ Lanjut: boleh buka posisi baru lagi')
        reset_at = c.get('resetAt') if isinstance(c.get('resetAt'), (int, float)) else 0
        if reset_at and reset_at > self.st.get('reset_at', 0):          # the website's "Nol-kan" button (only a recent press counts)
            self.st['reset_at'] = reset_at
            if reset_at > (time.time() - 900) * 1000 and self.st.get('loss_streak', 0):
                self.st['loss_streak'] = 0; self.st['brake_sent'] = 0; changes.append('Kalah beruntun di-nol-kan')
            save_state(self.st)
        close_at = c.get('closeAllAt') if isinstance(c.get('closeAllAt'), (int, float)) else 0
        if close_at and close_at > self.st.get('close_all_at', 0):            # EMERGENCY from the website (confirmed twice in the app)
            self.st['close_all_at'] = close_at; save_state(self.st)
            if close_at > (time.time() - 600) * 1000: self.close_all()            # only a press from the last 10 minutes counts
        if reload:
            try: self.load_symbols()
            except RuntimeError as e: log.warning('Muat ulang koin gagal: %s', e)
        if changes:
            log.info('Setelan dari website: %s', '; '.join(changes))
            if not quiet: notify(self.cfg, '⚙️ Setelan baru dari website\n' + '\n'.join(f'• {x}' for x in changes))
            fetch_control(self.cfg, self.applied())   # tell the website what is used now

    def close_all(self):
        """close every position THIS bot opened, at market (reduce-only), then cancel their TP/SL; manual positions are not touched"""
        own = dict(self.st.get('positions') or {})
        log.error('DARURAT dari website: tutup %d posisi bot sekarang.', len(own))
        if self.cfg['dry_run'] or not own:
            notify(self.cfg, '🚨 Darurat dari website\nTidak ada posisi bot yang terbuka. Bot dijeda (tidak buka posisi baru).', 'error'); return
        try: live = self.positions()
        except RuntimeError as e:
            notify(self.cfg, f'🚨 Darurat: daftar posisi tidak terbaca\n{e}\nTUTUP MANUAL di app Binance!', 'error'); return
        done = []
        for sym, p in own.items():
            side = p.get('side', 'SELL'); amt = live.get(sym, 0)
            if (amt > 0) if side == 'BUY' else (amt < 0):
                self.close_now(sym, abs(amt), side); done.append(coin(sym))
        time.sleep(3); self.manage()                                       # books the closes (manual) and cancels the leftover TP/SL
        notify(self.cfg, f"🚨 Darurat dari website\n{len(done)} posisi ditutup{': ' + ', '.join(done) if done else ''}.\nBot dijeda. Lanjutkan dari Atur → Kontrol bot.", 'error')

    def start_text(self):
        on = lambda p: self.cfg.get(f'{p}_enabled') and int(self.cfg.get(f'max_{p}_positions') or 0) > 0
        stop = float(self.cfg.get('stop_balance_usdt') or 0); mx = int(self.cfg.get('max_loss_streak') or 0)
        lines = [f"🟢 Bot aktif · {'TESTNET' if self.cfg['testnet'] else 'akun asli'}" + (' · DRY RUN' if self.cfg['dry_run'] else ''),
                 f"IFVG   {'SELL FVG 24j · maks ' + str(self.cfg['max_iv_positions']) if on('iv') else 'mati'}",
                 f"SQZ    {'SELL squeeze H4 · maks ' + str(self.cfg['max_sq_positions']) if on('sq') else 'mati'}",
                 f"BIGB   {'BUY koin besar · maks ' + str(self.cfg['max_bh_positions']) if on('bh') else 'mati'}",
                 f"ALTS   {'SELL altcoin H4 · maks ' + str(self.cfg['max_a2_positions']) if on('a2') else 'mati'}",
                 f"Risiko {self.risk_text()} per trade · maks {int(float(self.cfg.get('gross_r_max') or 0))} posisi bersamaan",
                 f"Rem    {str(mx) + ' SL beruntun' if mx > 0 else 'beruntun mati'} · saldo {'$' + usd(stop) if stop > 0 else 'mati'}"]
        legacy = [k for k, v in self.st['positions'].items() if strat_of(v) not in PARTS]
        if legacy: lines.append(f"Posisi lama  {', '.join(coin(x) for x in legacy)} (selesai sendiri di SL/TP)")
        if self.paused: lines.append('⏸ Dijeda dari website')
        lines.append(f'Versi {BOT_VERSION}')
        return '\n'.join(lines)

    def run(self):
        self.api.sync_time(); self.load_symbols()
        self.control(quiet=True)
        if self.cfg['api_key']:
            try:
                log.info('API key OK, saldo USDT di dompet Futures: %.2f', self.balance())
                if self.positions_mode_hedge(): log.error('Akun memakai Hedge Mode. Ubah ke One-way Mode di Binance Futures (Pengaturan -> Mode Posisi), lalu jalankan lagi.'); return
            except RuntimeError as e:
                log.error('API key belum bisa dipakai: %s', e)
                log.error('Cek: izin "Aktifkan Futures" dicentang, IP VPS sudah ditambahkan, api_key/api_secret tersalin lengkap, testnet sesuai akun.')
                notify(self.cfg, f'🔑 Bot tidak bisa mulai\nAPI key ditolak Binance: {e}', 'error')
                return
        if 'loss_streak' not in self.st:                                     # first run: count the SLs at the end of the history
            n = 0
            for c in reversed(self.st.get('closed', [])):
                if c[2] == 'tp': break
                if c[2] == 'sl': n += 1
            self.st['loss_streak'] = n; save_state(self.st)
        for line in self.start_text().split('\n'): log.info(line)
        if any(v.get('trail') for v in self.st['positions'].values()):
            log.warning('Ada posisi BIG lama dengan SL ikut naik: versi ini tidak menggeser SL lagi, posisi itu selesai di SL terakhirnya.')
        notify(self.cfg, self.start_text())
        self.push_balance()
        last_sync = time.time()
        while True:
            if time.time() - self.ctl_at > 60: self.control()
            if time.time() - getattr(self, 'bal_pushed', 0) > (60 if self.st['positions'] else 900): self.push_balance()   # every minute while positions are open, else every 15 min
            if os.path.exists(STOP_FILE):
                log.info('stop.flag ditemukan, bot berhenti.')
                notify(self.cfg, '⏹ Bot berhenti (perintah --stop)\nPosisi terbuka tetap aman dengan SL/TP di Binance.'); return
            if os.path.exists(RESET_FILE):
                try: os.remove(RESET_FILE)
                except OSError: pass
                self.st['loss_streak'] = 0; save_state(self.st)
                log.info('Hitungan kalah beruntun di-reset ke 0.'); notify(self.cfg, '🔄 Kalah beruntun di-nol-kan\nBot kembali membuka posisi baru.')
            now_s = int(time.time() + self.api.offset / 1000)
            sigs = []
            b6 = now_s // H6 * H6
            if b6 > self.st.get('last_iv', 0) and now_s - b6 >= 20:            # 20 s after every H6 close (UTC 00/06/12/18)
                self.st['last_iv'] = b6; save_state(self.st)
                log.info('H6 %s UTC tutup: cek IFVG', datetime.fromtimestamp(b6, timezone.utc).strftime('%Y-%m-%d %H:%M'))
                s_iv = self.scan_iv(now_s)
                if s_iv: sigs += s_iv
                else: log.info('IFVG: tidak ada sinyal.')
            b4 = now_s // H4 * H4
            if b4 > self.st.get('last_sq', 0) and now_s - b4 >= 20:            # 20 s after every H4 close (UTC 00/04/08/12/16/20)
                self.st['last_sq'] = b4; save_state(self.st)
                log.info('H4 %s UTC tutup: cek SQZ & ALTS', datetime.fromtimestamp(b4, timezone.utc).strftime('%Y-%m-%d %H:%M'))
                s_sq = self.scan_sq(now_s)
                if s_sq: sigs += s_sq
                else: log.info('SQZ: tidak ada sinyal.')
                s_a2 = self.scan_a2(now_s)
                if s_a2: sigs += s_a2
                else: log.info('ALTS: tidak ada sinyal.')
            hb = now_s // H1 * H1
            if hb > self.st.get('last_bh', 0) and now_s - hb >= 20:            # every H1 close: BIGB
                self.st['last_bh'] = hb; save_state(self.st)
                sigs += self.scan_bh(now_s)
            if sigs: self.open_signals(sigs)
            try: self.manage()
            except RuntimeError as e: log.warning('Cek posisi gagal: %s', e)
            try: self.summary()
            except Exception as e: log.warning('Ringkasan gagal: %s', e)
            if time.time() - last_sync > 3600:
                try: self.api.sync_time(); self.load_symbols()
                except RuntimeError as e: log.warning('%s', e)
                last_sync = time.time()
            time.sleep(30)


def schtasks(*args):
    r = subprocess.run(['schtasks', *args], capture_output=True, text=True)
    return r.returncode, (r.stdout + r.stderr).strip()


def sync_command(args):
    """--sync: repair after another bot (or a crash) left positions the bot does not know about.
    1) every open Binance position the bot does not know is adopted (SL/TP read from its Binance orders) so its close gets reported;
    2) every coin named on the command line that is already closed gets its missed close report (from the last 14 days of trades)."""
    try:
        lk = socket.socket(); lk.bind(('127.0.0.1', LOCK_PORT))
    except OSError:
        sys.exit('Bot masih berjalan. Hentikan dulu: python snr_bot.py --stop  (tunggu ±40 detik), lalu jalankan --sync lagi.')
    setup_log(); cfg = load_config()
    strat = next((a.split('=', 1)[1] for a in args if a.startswith('strat=')), 'iv')
    if strat not in STRAT_NAME: sys.exit('strat harus ' + ', '.join(STRAT_NAME))
    syms = [a.upper() for a in args if not a.startswith('strat=')]
    api = Binance(cfg); api.sync_time()
    st = load_state(); st.setdefault('positions', {})
    nowms = int(time.time() * 1000)
    def history(sym):    # Binance gives at most 7 days per call: read the last 14 days in two windows, oldest first
        out = []
        for k in (2, 1):
            try: out += api.get('/fapi/v1/userTrades', {'symbol': sym, 'startTime': nowms - k * 7 * 86_400_000 + 1, 'endTime': nowms - (k - 1) * 7 * 86_400_000, 'limit': 1000}, signed=True)
            except RuntimeError as e: print(f'{sym}: riwayat tidak terbaca ({e})')
        uniq = {(x.get('id'), x['orderId'], x['time'], x['qty']): x for x in out}          # no double count where the windows touch
        return sorted(uniq.values(), key=lambda x: (int(x['time']), int(x.get('id', 0))))
    vw = lambda xs: sum(float(x['price']) * float(x['qty']) for x in xs) / max(1e-12, sum(float(x['qty']) for x in xs))
    # 1) adopt unknown open positions
    try: rows = api.get('/fapi/v3/positionRisk', signed=True)
    except RuntimeError: rows = api.get('/fapi/v2/positionRisk', signed=True)
    live = {r['symbol']: r for r in rows if float(r.get('positionAmt') or 0) != 0}
    try: algos = api.get('/fapi/v1/openAlgoOrders', {}, signed=True)
    except RuntimeError as e: algos = []; print(f'Order SL/TP tidak terbaca: {e}')
    if isinstance(algos, dict): algos = algos.get('orders') or algos.get('rows') or []
    for sym, r in live.items():
        if sym in st['positions']: print(f'{sym}: sudah dikenal bot'); continue
        amt = float(r['positionAmt']); side = 'BUY' if amt > 0 else 'SELL'
        mine = [a for a in algos if a.get('symbol') == sym]
        typ = lambda a: str(a.get('orderType') or a.get('type') or '')
        sl = next((float(a['triggerPrice']) for a in mine if 'STOP' in typ(a) and 'PROFIT' not in typ(a)), 0.0)
        tp = next((float(a['triggerPrice']) for a in mine if 'TAKE_PROFIT' in typ(a)), 0.0)
        if not (sl > 0 and tp > 0):
            print(f'{sym}: SL/TP tidak ditemukan di Binance, dilewati. Cek manual di app Binance.'); continue
        tr = history(sym)
        ent = [x for x in tr if x['side'] == side]
        if not ent: print(f'{sym}: transaksi entry tidak ditemukan (lebih dari 14 hari?), dilewati.'); continue
        oid = ent[-1]['orderId']; fills = [x for x in ent if x['orderId'] == oid]
        p = {'ticket': f'{sym}-{oid}', 'side': side, 'strat': strat, 'entry': float(r.get('entryPrice') or vw(fills)), 'sl': sl, 'tp': tp,
             'qty': abs(amt), 'opened': int(fills[0]['time']) // 1000, 'trim_id': None,
             'sl_id': next((a.get('algoId') for a in mine if 'STOP' in typ(a) and 'PROFIT' not in typ(a)), None),
             'tp_id': next((a.get('algoId') for a in mine if 'TAKE_PROFIT' in typ(a)), None)}
        if strat in EXPIRE_HOURS: p.update(w=1.0, expire=p['opened'] + 3600 * EXPIRE_HOURS[strat])
        st['positions'][sym] = p
        report(cfg, {'event': 'open', 'strategy': strat, 'ticket': p['ticket'], 'symbol': sym, 'side': side, 'price': p['entry'], 'sl': sl, 'tp': tp, 'lot': p['qty'], 'time': p['opened']})
        print(f'{sym}: diambil alih ({STRAT_NAME[strat]} {side}, entry {p["entry"]}, SL {sl}, TP {tp}); TP/SL-nya nanti dilaporkan.')
    save_state(st)
    # 2) missed close reports
    for sym in syms:
        if sym in live: print(f'{sym}: masih terbuka di Binance, tidak ada yang dilaporkan.'); continue
        tr = history(sym)
        if not tr: print(f'{sym}: tidak ada transaksi 14 hari terakhir.'); continue
        last = tr[-1]['orderId']; cl = [x for x in tr if x['orderId'] == last]
        ex = cl[0]['side']; side = 'BUY' if ex == 'SELL' else 'SELL'
        ent = [x for x in tr if x['side'] == side and int(x['time']) < int(cl[0]['time'])]
        if not ent: print(f'{sym}: transaksi entry tidak ditemukan, dilewati.'); continue
        oid = ent[-1]['orderId']; fills = [x for x in ent if x['orderId'] == oid]
        t0 = int(fills[0]['time']); t1 = int(cl[-1]['time'])
        pnl = sum(float(x['realizedPnl']) - float(x['commission']) for x in tr if t0 <= int(x['time']) <= t1 and x.get('commissionAsset') == 'USDT')
        try:
            inc = api.get('/fapi/v1/income', {'symbol': sym, 'incomeType': 'FUNDING_FEE', 'startTime': t0, 'endTime': t1}, signed=True)
            pnl += sum(float(x['income']) for x in inc)
        except RuntimeError: pass
        entry, exit_px = vw(fills), vw(cl); reason = 'tp' if pnl > 0 else 'sl'
        d = abs(exit_px - entry); sgn = 1 if side == 'BUY' else -1
        sl_px, tp_px = (entry - sgn * d / 2, exit_px) if reason == 'tp' else (exit_px, entry + sgn * 2 * d)
        ok = report(cfg, {'event': 'close', 'strategy': strat, 'ticket': f'{sym}-{oid}', 'symbol': sym, 'side': side, 'price': exit_px, 'profit': round(pnl, 2), 'reason': reason,
                          'lot': sum(float(x['qty']) for x in fills), 'entry': entry, 'sl': sl_px, 'tp': tp_px, 'time': t1 // 1000})
        print(f'{sym}: penutupan dilaporkan ({reason.upper()}, {pnl:+.2f} USDT)' if ok else f'{sym}: laporan ditolak website, cek log.')
    lk.close()
    print('Selesai. Jalankan bot lagi: python snr_bot.py --install')


def command(cmd):
    if cmd == '--install':
        if os.name != 'nt': sys.exit('--install hanya untuk Windows.')
        with open(BAT_FILE, 'w', encoding='utf-8') as f:
            f.write(f'@echo off\ncd /d "{HERE}"\n:loop\nif exist "{STOP_FILE}" goto end\n"{sys.executable}" "{os.path.abspath(__file__)}"\n'
                    f'if exist "{STOP_FILE}" goto end\ntimeout /t 30 /nobreak >nul\ngoto loop\n:end\n')
        if os.path.exists(STOP_FILE): os.remove(STOP_FILE)
        code, out = schtasks('/create', '/tn', TASK, '/tr', f'"{BAT_FILE}"', '/sc', 'onstart', '/ru', 'SYSTEM', '/rl', 'HIGHEST', '/f')
        if code: sys.exit(f'Gagal membuat autostart (jalankan Command Prompt sebagai Administrator):\n{out}')
        code, out = schtasks('/run', '/tn', TASK)
        print('Bot berjalan di latar belakang dan otomatis jalan lagi setiap VPS menyala.' if code == 0 else out)
        print('Cek:  python snr_bot.py --status     Berhenti:  python snr_bot.py --stop')
    elif cmd == '--stop':
        open(STOP_FILE, 'w').close()
        print('Perintah berhenti dikirim. Bot berhenti dalam ±30 detik (posisi tetap punya SL/TP). Jalankan lagi: python snr_bot.py --install')
    elif cmd == '--reset':
        open(RESET_FILE, 'w').close()
        print('Reset dikirim. Dalam ±30 detik hitungan kalah beruntun jadi 0 dan bot boleh buka posisi lagi (bot harus sedang berjalan).')
    elif cmd == '--uninstall':
        open(STOP_FILE, 'w').close(); schtasks('/end', '/tn', TASK)
        code, out = schtasks('/delete', '/tn', TASK, '/f')
        print('Autostart dihapus, bot berhenti.' if code == 0 else out)
    elif cmd == '--test':
        cfg = load_config()
        if not cfg['report_key']: sys.exit('report_key kosong di snr_bot_config.json')
        t = int(time.time()); tk = f'TEST-{t}'
        report(cfg, {'event': 'open', 'strategy': 'iv', 'ticket': tk, 'symbol': 'TESTUSDT', 'side': 'SELL', 'price': 1.2345, 'sl': 1.2716, 'tp': 1.1603, 'lot': 107.8, 'time': t - 7 * 3600})
        report(cfg, {'event': 'close', 'strategy': 'iv', 'ticket': tk, 'symbol': 'TESTUSDT', 'side': 'SELL', 'price': 1.1603, 'profit': 7.86, 'reason': 'tp', 'lot': 107.8, 'time': t})
        notify(cfg, '🧪 Pesan tes\nKalau ini sampai, laporan bot ke Telegram berfungsi.')
        print('3 pesan tes dikirim (posisi TEST dibuka, ditutup TP, dan info). Hapus trade TEST di jurnal website (Trade -> Crypto) bila sudah dilihat.')
    elif cmd == '--sync':
        sync_command(sys.argv[2:])
    elif cmd == '--status':
        try:
            with open(LOG_FILE, encoding='utf-8') as f: lines = f.readlines()[-15:]
            print(''.join(lines))
        except FileNotFoundError: print('Belum ada log.')
        print('stop.flag ada -> bot dihentikan' if os.path.exists(STOP_FILE) else '')
    else:
        sys.exit('Perintah: --install, --status, --stop, --reset, --uninstall, --test, --sync')


if __name__ == '__main__':
    if len(sys.argv) > 1: command(sys.argv[1]); sys.exit(0)
    try:                                          # only one bot at a time (a second copy would double the orders)
        _lock = socket.socket(); _lock.bind(('127.0.0.1', LOCK_PORT))
    except OSError:
        sys.exit('Bot sudah berjalan (mungkin di latar belakang). Cek: python snr_bot.py --status · hentikan: python snr_bot.py --stop')
    if os.path.exists(STOP_FILE): os.remove(STOP_FILE)
    setup_log()
    cfg = load_config()
    log.info('Bot IQBA (IFVG + SQZ + BIGB + ALTS) %s mulai', BOT_VERSION)
    try:
        Bot(cfg).run()
    except KeyboardInterrupt:
        log.info('Bot dihentikan. Posisi terbuka tetap punya SL/TP di Binance.')
        notify(cfg, '⏹ Bot dihentikan manual (Ctrl+C)\nPosisi terbuka tetap aman dengan SL/TP di Binance.')
    except Exception as e:
        log.exception('Bot error: %s', e)
        notify(cfg, f'💥 Bot error dan berhenti\n{e}\nMode autostart: jalan lagi otomatis dalam 30 detik.', 'error')
        raise
