#!/usr/bin/env python3
"""
Bot Binance USDⓈ-M Futures — 1 SELL + 1 BUY, Pure 1:2 TP/SL, ZERO Auto-Close. Versi 2026.12.26.1.
100% Market Order, tanpa retest, tanpa TP sebagian, tanpa geser SL: posisi hanya selesai di SL / TP di server Binance.
Posisi lama dari versi sebelumnya tetap dipantau sampai tertutup sendiri di SL / TP.

P12S (SELL, journal key 'xs'), dicek tiap 15 menit pada 2 jam terakhir, semua altcoin USDT ≥ $20 jt/hari (rata-rata 30 hari), umur ≥ 60 hari:
  Sinyal   = 2 jam terakhir sebagai satu candle MERAH KUAT (body ≥ 0,9 × ATR14(H4), body/range ≥ 0,45) tutup di bawah low 24 jam sebelumnya,
             D1 close < EMA50(D1), BTC 24 jam ≥ −5%, BTC < EMA50 (candle 60 menit).
  Orderflow= L/S top trader BTC ≥ 1,15 (confirm_live) DAN dual funding ≥ 0 (settled & berjalan, fail-closed).
  Koin     = hanya koin yang trader besarnya jelas long: rasio akun long/short top trader koin itu ≥ 2,5 (±71% long; tidak terbaca = tidak SELL).
  Pasar    = tidak SELL saat pasar terlalu tenang: jarak return 72 jam antar koin (persentil 75 − 25) < 4,5%.
  Slot     = maks 3, urut body candle terbesar, jarak antar entry SELL minimal 2 jam (supaya tidak masuk serentak di satu gerakan BTC).
  Exit     = SL 1,2 × ATR14(H4), jarak 1,5%..4,29% (di luar batas dilewati) · TP = 2 × risiko. Jeda 4 jam per koin.

SQZ-A (BUY, journal key 'xb'), dicek tiap 15 menit pada 60 menit terakhir, semua altcoin USDT ≥ $20 jt/hari:
  Sinyal   = D1 close > EMA20(D1), BTC > EMA20 (candle 60 menit), candle 60 menit hijau (body ≥ 45%) tutup di atas high 6 jam sebelumnya,
             volume ≥ 2,0× rata-rata 168 jam, dan harga paling jauh 2% di bawah puncak 20 hari ATAU rasio akun long/short ≤ 0,6.
  Orderflow= taker buy ≥ 53% DAN dual funding ≤ 0 (settled & berjalan, fail-closed).
  Pasar    = tidak BUY saat pasar sudah naik terlalu tinggi (median return 72 jam semua koin ≥ 7%) atau terlalu liar (jarak antar koin ≥ 8%).
  Slot     = maks 3, urut lonjakan volume tertinggi. Exit = SL 2,0 × ATR14(H1) (0,4%..12%) · TP = 2 × risiko. Jeda 4 jam per koin.

Semua: risiko per trade sama, maks 3 SELL + 3 BUY, maks 1 posisi per koin (One-Way Mode), rem kalah beruntun default 30.
Batas itu menghitung semua posisi di akun Binance Futures ini, juga yang dibuka sendiri dari app.
Batas 3 per arah dipilih supaya satu gerakan BTC tidak menyeret banyak posisi sekaligus: bila satu arah kena SL semua, ruginya sekitar 3 x risiko per trade.
Uji Jan 2021–Des 2026 (665 koin, candle 15 menit, funding nyata, biaya 0,32% bolak-balik):
  Gabungan : 17,6 trade/bln · WR 47,8% · PF 1,65 · +460R · DD 15R. Tahun 2026 saja: 16,5/bln · WR 49,5% · +74R · DD 9R.
  Angka ini dipilih dari banyak percobaan pada data yang sama: perkirakan hasil live lebih rendah (WR 43-46%). Bukan janji hasil.

Remote settings (website Atur -> Kontrol bot, dicek tiap ~60 dtk): risiko, on/off & maks posisi P12S / SQZ-A, maks bersamaan, rem, jeda.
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
                                    python snr_bot.py --sync [SOLUSDT ...] [strat=xs|xb|iv|sq|bh|a2]
                                        (bot stopped first) adopt open Binance positions the bot does not know (SL/TP from Binance) so their
                                        close is reported, and send the missed close reports of the listed coins (last 14 days) to the website
"""
import functools, hashlib, hmac, json, logging, math, os, random, socket, subprocess, sys, threading, time, urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed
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
BOT_VERSION = '2026.12.26.1'
LOCK_PORT = 47219

DEFAULT_CONFIG = {
    "testnet": True,                 # true = demo-fapi.binance.com (uang mainan); false = akun asli
    "api_key": "",                   # isi sendiri, jangan dibagikan
    "api_secret": "",
    "dry_run": True,                 # true = hanya tulis sinyal ke log, tidak pasang order
    "risk_mode": "percent",          # "percent" = % dari saldo USDT, "usdt" = jumlah tetap (diatur dari website)
    "risk_percent": 0.30,            # risiko per trade (% saldo): 0,30% (konsensus audit 7 thn + stres telat +30m, aman DD ≤20%)
    "risk_usdt": 2.0,                # risiko per trade (USDT) bila risk_mode = usdt
    "xs_enabled": True,              # P12S: SELL altcoin ≥$20jt, tiap 15 menit: 2 jam merah kuat jebol low 24 jam + Dual Funding ≥ 0 · SL 1,2 ATR (1,5%..4,3%) · Pure TP 1:2
    "max_xs_positions": 3,           # maks posisi P12S (bisa diatur 0..3 di website)
    "xs_risk_mult": 1.0,             # risiko P12S = 1,0 x risiko per trade
    "xb_enabled": True,              # SQZ-A: BUY altcoin ≥$20jt, tiap 15 menit: break 6j + body ≥45% + vol ≥2x + TBR ≥53% + Dual Funding ≤0 · SL 2,0 ATR(H1) · Pure TP 1:2
    "max_xb_positions": 3,           # maks posisi SQZ-A (bisa diatur 0..3 di website)
    "xb_risk_mult": 1.0,             # risiko SQZ-A = 1,0 x risiko per trade
    "ob_enabled": False,             # OB dimatikan (14 Des 2026): fokus 1 SELL (P12S-HF) + 1 BUY (SQZ-A) saja
    "max_ob_positions": 0,           # nonaktif (posisi OB lama tetap ditutup sendiri oleh SL/TP di Binance)
    "max_ob_side": 4,                # legacy
    "ob_risk_mult": 1.0,             # legacy
    "auto_update": False,            # bawaan mati untuk menjaga forward-test tetap beku; nyalakan manual bila ingin auto-update bertanda tangan
    "confirm_live": True,            # konfirmasi: SELL dilewati bila top trader L/S BTC < 1,15 (Dual Funding gate selalu aktif fail-closed)
    "gross_r_max": 6.0,              # maks posisi P12S + SQZ-A terbuka bersamaan (bisa diatur 1..6 di website)
    "stop_balance_usdt": 0,          # rem: tidak buka posisi baru bila saldo Futures di bawah angka ini (0 = mati, atur sendiri di website)
    "equity_stop_pct": 0.0,          # rem drawdown otomatis % dari puncak (0 = mati; isi mis. 20 bila ingin aktif)
    "max_loss_streak": 30,           # rem kalah beruntun (default 30; lanjut: python snr_bot.py --reset)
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
PV, KEEP, RR, H4_LIMIT, D1_LIMIT = 5, 10, 2.0, 600, 300
# P12S (SELL, 26 Dec 2026: checked every 15 minutes on the last 2 hours as one red candle: body >= 0.9*ATR H4, body/range >= 0.45, close under the low of the 24 hours before them;
# >= $20M/d, D1 < EMA50, BTC 24h >= -5%, big accounts of the coin >= 2.5 long/short, SL 1.2*ATR H4 1.5%..4.29%, Dual Funding >= 0 fail-closed, 4h coin cooldown, 2h between SELL entries, Pure TP 1:2)
X1S_WIN, X1S_LOW, X1S_BODY, X1S_BR, X1S_SLK, X1S_RR = 8, 96, 0.9, 0.45, 1.2, 2.0      # WIN, LOW = 2 hours and 24 hours in 15m candles
X1S_BTC_DROP, X1S_SL_MIN, X1S_SL_MAX = 0.05, 0.015, 0.05 * X1S_SLK / 1.4              # max stop = the same volatility limit (5% at 1.4 ATR) for every multiple
X1S_MIN_VOL, X1S_CD_H, X1S_GAP = 20_000_000, 4, 2 * 3600
X1S_M15_QUICK, X1S_M15_FULL = 99, 1500                   # 15m candles for the shape check (request weight 1) / with 15 days of history for the ATR
# SELL only on coins where the big accounts are clearly long: top-trader ACCOUNT long/short ratio of the coin >= 2.5 (at least 71% of them), unreadable = no SELL
XS_TOP_MIN = 2.5
# At most 3 SELL and 3 BUY are open (2026.12.25.2): one BTC move stops all coins of one side out at once, so this is the most that can go wrong together.
MAX_SIDE = 3
# Market gates from the 72h returns of all liquid coins (one value per hour, fail-closed): spread = 75th - 25th percentile. SELL needs a spread >= 4.5%, BUY a median < 7% and a spread < 8%
XS_CALM, XB_HOT, XB_WILD, MKT_MIN_COINS = 0.045, 0.07, 0.08, 30
LATE_SCAN = 420                   # seconds after the candle close until which a scan may still open positions (restart, slow network)
# Perisai BTC (candle 60 menit): SELL butuh BTC < EMA50, BUY butuh BTC > EMA20 (fail-closed)
BTC_H1_EMA_SELL, BTC_H1_EMA_BUY = 50, 20
# SQZ-A (BUY, 25 Dec 2026: checked every 15 minutes on the last 60 minutes: D1>EMA20, close>6h high, green body/range>=0.45, vs1>=2.0 over 168h, tbr1>=0.53,
# close at most 2% under the 20-day high OR account ratio <= 0.6, Dual Funding<=0 fail-closed, SL 2.0*ATR H1 0.4%..12%, 4h coin cooldown, top-8 by vs1)
SQZ_VS, SQZ_VOL_WIN, SQZ_TBR, SQZ_BR, SQZ_HI_WIN, SQZ_TOPK, SQZ_CD_H = 2.0, 168, 0.53, 0.45, 6, 8, 4
SQZ_SLK, SQZ_RR, SQZ_SL_MIN, SQZ_SL_MAX = 2.0, 2.0, 0.004, 0.12
SQZ_D20_WIN, SQZ_D20_NEAR, SQZ_LS_MAX = 480, -0.02, 0.6
SQZ_M15_QUICK, SQZ_M15_FULL = 30, 4 * (480 + 1) + 4      # 15m candles for the shape check / for the full check (20 days)
X1B_TRIG, X1B_CD_H, X1B_TOPK = 0.014, 4, 8   # legacy aliases kept for compatibility
X1B_SLK, X1B_RR, X1B_SL_MIN, X1B_SL_MAX = SQZ_SLK, SQZ_RR, SQZ_SL_MIN, SQZ_SL_MAX
SCAN_WORKERS = 8
M5, M15 = 300, 900
# Legacy constants kept for older open positions
# OB (order block H1, BUY + SELL, 12 Dec 2026): limit at the OB middle, SL 1.5 ATR14(H1) 0.25%..5%, Pure TP 2R, no auto-close
OB_W, OB_SLK, OB_RR, OB_SL_MIN, OB_SL_MAX = 3, 1.0, 2.0, 0.0025, 0.05   # SL 1.0 ATR from .8 (ob_wick.py: PF 1.35 vs 1.27 at 1.5 ATR)
OB_LIFE_H, OB_H1_N, OB_SKIP_UTC = 72, 160, (4, 5, 6, 7)   # setup lives 72 H1 candles after the BOS; no resting orders 04:00-08:00 UTC
A2_HOURS, IV_HOURS, SQ_HOURS, BH_HOURS = 504, 240, 96, 12
NOT_COINS = ('USDCUSDT', 'BTCDOMUSDT', 'FDUSDUSDT', 'USDPUSDT', 'TUSDUSDT', 'DEFIUSDT')
H1, H4, H6 = 3600, 4 * 3600, 6 * 3600
LINE = '━━━━━━━━━━━━'
SHADOW_FILE = os.path.join(HERE, 'confirm_shadow.csv')
UPDATE_URL = 'https://xauusd-research.vercel.app/bot/snr_bot.py'
UPDATE_MARK = os.path.join(HERE, 'update.json')        # {"from", "to", "at"} while a fresh update is on probation
UPDATE_SKIP = os.path.join(HERE, 'update_skip.json')   # versions that crashed and were rolled back: never install again
PREV_FILE = os.path.join(HERE, 'snr_bot.prev.py')
# owner's RSA-3072 public key: an update is installed ONLY when its signature (snr_bot.py.sig) verifies with this key.
# The private key never leaves the owner's build machine, so a hacked website cannot push code to this bot.
SIGN_N = int('C518208B959FD4677B0991B3A151348389871E728F659C39CBAB6E0DE1855905E426BBE07D33AC58FB324E99C002601FC33974F57624C28B7104F133F642ABF1BB9CCA2CC5D35C02145E1EC328ABB3676EC194EC5867C72EDA83792E8EA2A7A3C55BF82B6AE8A5725C0038DF582A2E67B31F151B218DE24FA23087971D6274C204243098BBC8333072C6B2DF8DFE392DA89AB4D237532F28878BE976C39B85E2520152DBD01B73B5C89416454C219F0E08EF1057FD93B8BC1C1718012C2AC7980B08FB2DFC0E9C37262828B5A0EA3122F1B7C2D369C7CE88D18F7CA3BF78269C7CCA13FBCAEA48678CAF2A881327B5A1E710400F771A48B3E43770A2AD7AB9AC2D786E35FD6BCEAA2DD9656D5CBA250E573C77FC9DFB3ED818FC1C8E76616E4374E2AEF125CC02FA8B9EA5E89BF25FCA16A0145920FD6C7DBE7913A40897FD9EEEEE0233EAAF888DF8794113518864D51B4B8E966ADC67DD3372B908E0E672F8D73E21DCF9A80903562AA8D8B7024621C93F5A8CAA17B79BDB3A961D2CA410DF', 16)
PUB = 'https://fapi.binance.com'   # market data for the confirmations always comes from the real market (also on testnet)

# names of every part ever used (older positions still close under their own name in the journal)
STRAT_NAME = {'xs': 'P12S', 'xb': 'SQZ-A', 'iv': 'IFVG', 'sq': 'SQZ', 'bh': 'BIGB', 'a2': 'ALTS', 'snr': 'ALT', 'btc': 'BIG', 'mb': 'MACD', 'lst': 'LISTING', 'z7': 'Z7', 'bz': 'BZ', 'v2s': 'V2B SELL', 'v2b': 'V2B BUY', 'l8': 'L8', 'ob': 'OB'}
EXPIRE_HOURS = {'iv': IV_HOURS, 'sq': SQ_HOURS, 'bh': BH_HOURS, 'a2': A2_HOURS}   # P12S & SQZ-A: ZERO auto-close (not in EXPIRE_HOURS)
PARTS = ('xs', 'xb')                     # market-order parts; OB rests limits on its own path (scan_ob / ob_poll)

log = logging.getLogger('snr')


def setup_log():
    log.setLevel(logging.INFO)
    fmt_ = logging.Formatter('%(asctime)s %(levelname)s %(message)s', '%Y-%m-%d %H:%M:%S')
    for h in (logging.StreamHandler(sys.stdout), logging.FileHandler(LOG_FILE, encoding='utf-8')):
        h.setFormatter(fmt_); log.addHandler(h)


def cap_config(cfg):
    """An older snr_bot_config.json still says 8 SELL / 6 BUY / 12 together: a lower number counts, a higher one is cut to MAX_SIDE per side."""
    for k, hi in (('max_xs_positions', MAX_SIDE), ('max_xb_positions', MAX_SIDE), ('gross_r_max', 2 * MAX_SIDE)): cfg[k] = min(int(float(cfg.get(k) or 0)), hi)
    if cfg['gross_r_max'] < 1: cfg['gross_r_max'] = 2 * MAX_SIDE     # 0 meant "no total limit" in older versions
    return cfg


def load_config():
    if not os.path.exists(CONFIG_FILE):
        with open(CONFIG_FILE, 'w', encoding='utf-8') as f: json.dump(DEFAULT_CONFIG, f, indent=2)
        sys.exit(f'File pengaturan dibuat: {CONFIG_FILE}\nIsi api_key, api_secret (dan report_key), lalu jalankan lagi.')
    with open(CONFIG_FILE, encoding='utf-8') as f: cfg = cap_config({**DEFAULT_CONFIG, **json.load(f)})
    if not cfg['dry_run'] and (not cfg['api_key'] or not cfg['api_secret']):
        sys.exit('api_key / api_secret kosong di snr_bot_config.json')
    return cfg


def load_state():
    try:
        with open(STATE_FILE, encoding='utf-8') as f: return json.load(f)
    except FileNotFoundError:
        return {"positions": {}, "last_scan": 0}
    except Exception as e:
        log.error('File state %s rusak (%s) — hentikan agar posisi terbuka tidak hilang!', STATE_FILE, e)
        raise


_STATE_LOCK = threading.Lock()


def save_state(st):
    """Atomic write. The SELL and BUY scans run in parallel, so one writer at a time; tried again when the other scan changes the state
    during the dump (RuntimeError) or when Windows holds the file for a moment (WinError 5 / 32)."""
    with _STATE_LOCK:
        tmp = STATE_FILE + '.tmp'
        for i in range(6):
            try:
                data = json.dumps(st, indent=2)
                with open(tmp, 'w', encoding='utf-8') as f: f.write(data)
                os.replace(tmp, STATE_FILE); return
            except (OSError, RuntimeError):
                if i == 5: raise
                time.sleep(0.05 * (i + 1))


class LimitHit(RuntimeError):
    """Binance refused a request (418/429) or asked for a long pause: sending more makes it worse"""


class Binance:
    WEIGHT_SOFT = 1800       # of the 2400 request weight per minute: scan requests wait above this, the rest stays free for orders, SL/TP and position checks
    BULK = ('/fapi/v1/klines', '/fapi/v1/ticker/24hr', '/fapi/v1/fundingRate', '/fapi/v1/premiumIndexKlines')

    def __init__(self, cfg):
        self.base = 'https://demo-fapi.binance.com' if cfg['testnet'] else 'https://fapi.binance.com'
        self.key, self.secret = cfg['api_key'], cfg['api_secret'].encode()
        self._local = threading.local()
        self.offset = 0
        self._rl = threading.Lock(); self.used = (0, 0); self.cool_until = 0.0     # (minute, weight used in it) and the end of a pause Binance asked for

    @property
    def s(self):
        sess = getattr(self._local, 's', None)
        if sess is None:
            sess = requests.Session()
            if self.key: sess.headers['X-MBX-APIKEY'] = self.key
            self._local.s = sess
        return sess

    def sync_time(self):
        t = self.get('/fapi/v1/time')['serverTime']
        self.offset = t - int(time.time() * 1000)

    def _wait_s(self, path):
        """Seconds to wait before the next request, shared by all threads: a pause Binance asked for, and for scan requests also the minute limit."""
        t = time.time() + self.offset / 1000
        with self._rl: cool, (minute, used) = self.cool_until - time.monotonic(), self.used
        full = 61.5 - t % 60 if path in self.BULK and used >= self.WEIGHT_SOFT and int(t // 60) == minute else 0
        return max(cool, full, 0)

    def _note_limit(self, r, minute):
        """Remember the used weight of `minute` (when the request was sent, Binance clock) and a pause Binance asks for."""
        h = getattr(r, 'headers', None) or {}
        def num(k):
            try: return max(0.0, float(h.get(k) or 0))
            except (TypeError, ValueError): return 0.0
        used, pause = int(num('X-MBX-USED-WEIGHT-1M')), num('Retry-After')
        with self._rl:
            if used and minute >= self.used[0]:                    # answers can arrive out of order: keep the highest, unless the counter clearly started again
                self.used = (minute, max(used, self.used[1]) if minute == self.used[0] and used > self.used[1] - 500 else used)
            if r.status_code in (418, 429): self.cool_until = max(self.cool_until, time.monotonic() + (pause or (120 if r.status_code == 418 else 30)) + 0.5)

    def _hold(self, method, path, t0, urgent=False):
        """Wait until this request may go out. urgent = only for a pause Binance asked for, not for the minute budget of the scans."""
        while True:                                                # looked at again after the sleep: another thread may have been told to wait longer
            w = self._wait_s('' if urgent else path)
            if w <= 0: return
            if w > 75 or time.monotonic() - t0 > 150: raise LimitHit(f'Binance {method} {path}: batas request, Binance minta jeda {w:.0f} detik')     # an IP ban: sending more would make it longer
            time.sleep(w + (2 * random.random() if path in self.BULK else 0))          # scan threads do not all start again at the same moment

    def _req(self, method, path, params=None, signed=False):
        base_params = dict(params or {})
        order = signed and method == 'POST'; t0 = time.monotonic()
        for attempt in range(3):
            self._hold(method, path, t0)
            req_params = dict(base_params); minute = int((time.time() + self.offset / 1000) // 60)
            if signed:
                req_params['timestamp'] = int(time.time() * 1000) + self.offset
                req_params['recvWindow'] = 10000
                q = urllib.parse.urlencode(req_params)
                req_params['signature'] = hmac.new(self.secret, q.encode(), hashlib.sha256).hexdigest()
            try:
                r = self.s.request(method, self.base + path, params=req_params, timeout=20)
            except requests.RequestException as e:
                log.warning('Koneksi gagal (%s %s): %s', method, path, type(e).__name__)
                if order or attempt == 2:                          # an order may have reached Binance: never sent twice
                    raise RuntimeError(f'Binance {method} {path}: koneksi gagal ({type(e).__name__})')
                time.sleep(2 + 3 * attempt); continue
            self._note_limit(r, minute)
            if r.status_code in (418, 429) and attempt < 2:        # refused before execution, so orders and SL/TP may go again after the pause
                log.warning('Batas request Binance (%d), semua permintaan menunggu', r.status_code); continue
            try: data = r.json()
            except ValueError: data = {'msg': r.text}
            if r.status_code >= 400:
                raise RuntimeError(f"Binance {method} {path}: {data.get('code')} {data.get('msg')}")
            return data
        raise RuntimeError(f'Binance {method} {path}: gagal setelah 3 kali')

    def get(self, path, params=None, signed=False): return self._req('GET', path, params, signed)
    def post(self, path, params=None): return self._req('POST', path, params, True)
    def delete(self, path, params=None): return self._req('DELETE', path, params, True)


LIMIT_API = None                 # the Binance object of the running bot (set in run)


def pub_get(path, params, timeout=8, tries=3, urgent=False):
    """Public data of the real market (also on testnet). One IP has one limit: the pause and the minute budget of the bot's own requests count here too,
    and a refusal (418/429) starts that pause for every thread and is not repeated."""
    lim = LIMIT_API
    for att in range(tries):
        try:
            if lim: lim._hold('GET', path, time.monotonic(), urgent)
            minute = int((time.time() + (lim.offset if lim else 0) / 1000) // 60)
            r = requests.get(PUB + path, params=params, timeout=timeout)
            if lim: lim._note_limit(r, minute)
            if r.status_code in (418, 429): raise LimitHit(f'GET {path}: batas request ({r.status_code})')
            r.raise_for_status(); return r.json()
        except LimitHit: raise
        except Exception:
            if att == tries - 1: raise
            time.sleep(0.6 * (att + 1))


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


def roll_m15(m15, n):
    """Aggregate closed 15m candles (oldest first) into candles of n x 15 minutes that END at the latest closed 15m bar (4 = rolling H1, 16 = rolling H4).
    Stops at a gap: only the unbroken run up to the last bar is used."""
    i = len(m15) - 1
    while i > 0 and m15[i][0] - m15[i - 1][0] == M15: i -= 1
    m = m15[i:]; out = []
    for j in range(len(m) % n, len(m), n):
        g = m[j:j + n]
        out.append([g[0][0], g[0][1], max(x[2] for x in g), min(x[3] for x in g), g[-1][4], sum(x[5] for x in g), sum(x[6] for x in g)])
    return out


def roll_h1_from_m15(m15):
    return roll_m15(m15, 4)


def x1s_break(m15):
    """The last 2 hours (8 closed 15m candles) taken as one candle: (body, level) when it is red, body/range >= 0.45 and closes under the lowest low of the
    24 hours before it, else None. With less history than 26 hours the level can only be too high, so the quick check never loses a signal."""
    w, past = m15[-X1S_WIN:], m15[-X1S_WIN - X1S_LOW:-X1S_WIN]
    if len(w) < X1S_WIN or not past: return None
    o, hi, lo, c, lvl = w[0][1], max(r[2] for r in w), min(r[3] for r in w), w[-1][4], min(r[3] for r in past)
    if not (c > 0 and o > c and hi > lo and (o - c) / (hi - lo) >= X1S_BR and c < lvl): return None
    return o - c, lvl


def x1s_signal(m15):
    """P12S Direct SELL signal at the LAST closed 15m candle (26 Dec 2026): x1s_break with a body >= 0.9 x ATR14 of the 4-hour candles that end at the same moment.
    Returns (atr4, body_atr, level) or None."""
    h4, brk = roll_m15(m15, 16), x1s_break(m15)
    if len(h4) < 30 or not brk: return None
    a4 = wilder(h4, 14)[-1]
    if not (a4 > 0 and brk[0] >= X1S_BODY * a4): return None
    return a4, brk[0] / a4, brk[1]


def sqza_quick_ok(m15):
    """Fast shape check on the last 28 closed 15m candles (7 hours): green 60-minute candle, body/range >= 0.45, close above the high of
    the 6 hours before it, taker buys >= 53%. The volume, 20-day high and ATR need the long history fetched afterwards."""
    h1 = roll_h1_from_m15(m15[-4 * (SQZ_HI_WIN + 1):])
    if len(h1) < SQZ_HI_WIN + 1: return False
    _, op, hi, lo, cl, qv, tbq = h1[-1]
    if not (cl > 0 and qv > 0 and hi > lo and cl > op and (cl - op) / (hi - lo) >= SQZ_BR): return False
    return cl > max(r[2] for r in h1[-(SQZ_HI_WIN + 1):-1]) and tbq / qv >= SQZ_TBR


def near_20d_high(h1):
    """close / highest high of the 480 hours before the last candle - 1; None when the history is shorter"""
    if len(h1) < SQZ_D20_WIN + 1: return None
    return h1[-1][4] / max(r[2] for r in h1[-(SQZ_D20_WIN + 1):-1]) - 1


def quantile(v, q):
    """linear-interpolation quantile (same as numpy)"""
    v = sorted(v); x = (len(v) - 1) * q; i = int(math.floor(x)); j = min(i + 1, len(v) - 1)
    return v[i] + (v[j] - v[i]) * (x - i)


def account_ratio(sym, at_ms, top=False):
    """long/short ratio of the accounts on this coin: ALL accounts, or top=True only the big ones (Binance top traders). Latest 5m row stamped <= at_ms, at most 60 min old; None when unreadable"""
    path = '/futures/data/topLongShortAccountRatio' if top else '/futures/data/globalLongShortAccountRatio'
    try:
        rows = pub_get(path, {'symbol': sym, 'period': '5m', 'limit': 3, 'endTime': at_ms}, timeout=6, tries=2)
        last = max((x for x in rows if int(x['timestamp']) <= at_ms), key=lambda x: int(x['timestamp']), default=None)
        if last is None or at_ms - int(last['timestamp']) > 3_600_000: return None
        v = float(last['longShortRatio'])
        return v if 0 < v < math.inf else None
    except Exception as e:
        log.warning('Rasio %s %s tidak terbaca: %s', 'trader besar' if top else 'akun', sym, e); return None


def sqza_h1_signal(h1):
    """SQZ-A Direct BUY signal on the LAST closed 60-minute candle (rolling H1, 25 Dec 2026):
    close > highest high of the 6 H1 bars before it, green body/range >= 0.45, volume surge vs1 >= 2.0x (vs 168h mean incl. current bar),
    taker buy quote ratio tbr1 >= 0.53, SL = 2.0 * ATR14(H1) within 0.4%..12%.
    Returns (atr1, vs1, tbr1, level, sl_px) or None."""
    n = len(h1)
    if n < SQZ_VOL_WIN: return None
    last = h1[-1]
    op, hi, lo, cl, qv = last[1], last[2], last[3], last[4], last[5]
    tbq = last[6] if len(last) > 6 else 0.0
    rng = hi - lo
    if not (cl > 0 and qv > 0 and rng > 0 and cl > op and (cl - op) / rng >= SQZ_BR): return None
    hi24 = max(r[2] for r in h1[-(SQZ_HI_WIN + 1):-1])
    if not (cl > hi24): return None
    tbr1 = tbq / qv
    if tbr1 < SQZ_TBR: return None
    avg_qv = sum(r[5] for r in h1[-SQZ_VOL_WIN:]) / SQZ_VOL_WIN
    if not (avg_qv > 0): return None
    vs1 = qv / avg_qv
    if vs1 < SQZ_VS: return None
    atr1 = wilder(h1, 14)[-1]
    if not (atr1 > 0): return None
    sd = SQZ_SLK * atr1
    sl_frac = sd / cl
    if not (SQZ_SL_MIN <= sl_frac <= SQZ_SL_MAX): return None
    return atr1, vs1, tbr1, hi24, cl - sd


def compute_current_funding(prem_rows, last_settle_ms, h1_close_ms, iv_h):
    """Self-computed Binance current funding estimate from closed 1h premiumIndexKlines (settlement-hour safe, fail-closed).
    - Mid-interval: linearly time-weighted mean P of closed 1h premium closes opened at/after last_settle_hour_ms, then P + clamp(I - P, -5e-4, +5e-4).
    - Settlement hour (no closed bar opened >= last_settle_hour_ms yet): uses the just-closed H1 bar's premium close (exact B-F2-live / SQZ-A-live parity).
    Returns float or None if premium bars are missing."""
    closed = [r for r in prem_rows if int(r[0]) + 3_600_000 <= h1_close_ms]
    if not closed: return None
    iv_h = float(iv_h) if iv_h and float(iv_h) > 0 else 8.0
    interest = 0.0001 * iv_h / 8.0
    # Binance stamps fundingTime a few ms after the hour (e.g. :00:00.004); snap to the exact UTC hour boundary for 1h kline matching.
    settle_hr_ms = int(round(last_settle_ms / 3_600_000.0)) * 3_600_000
    seg = [float(r[4]) for r in closed if int(r[0]) >= settle_hr_ms]
    if seg:
        m = len(seg)
        pm = sum((j + 1) * x for j, x in enumerate(seg)) / (m * (m + 1) / 2.0)
    else:
        # Settlement hour: use the just-closed H1 bar (must end at h1_close_ms)
        if int(closed[-1][0]) + 3_600_000 != h1_close_ms: return None
        pm = float(closed[-1][4])
    return pm + max(-0.0005, min(0.0005, interest - pm))


def dual_funding_check(sym, h1_close_ms, iv_map=None, get_fn=None, retry_sleep=3.0, retry_delays=None):
    """Read real Binance settled funding (/fapi/v1/fundingRate) and self-computed current funding (/fapi/v1/premiumIndexKlines).
    Always reads from PUB (real market, also on testnet). FAIL-CLOSED: returns (None, None) on any error, lag, or stale data.
    E1 (v2026.12.19.1): retries transient GET errors twice and settlement-hour publish lag up to 45s (3/5/7/10/20s)."""
    getter = get_fn or pub_get
    if retry_delays is None:
        delays = (3.0, 5.0, 7.0, 10.0, 20.0) if (retry_sleep and retry_sleep > 0 and get_fn is None) else ((retry_sleep,) if retry_sleep and retry_sleep > 0 else ())
    else:
        delays = tuple(retry_delays)
    try:
        def _load_settled():
            rows = getter('/fapi/v1/fundingRate', {'symbol': sym, 'limit': 3})
            s = [x for x in (rows or []) if int(x['fundingTime']) <= h1_close_ms + 15_000]
            s.sort(key=lambda x: int(x['fundingTime']))
            return s
        settled = _load_settled()
        if not settled: return None, None
        iv_h = (iv_map or {}).get(sym)
        if not iv_h and len(settled) >= 2:
            gap_h = round((int(settled[-1]['fundingTime']) - int(settled[-2]['fundingTime'])) / 3_600_000.0)
            if 1 <= gap_h <= 24: iv_h = float(gap_h)
        if not iv_h: iv_h = 8.0
        iv_ms = int(round(iv_h)) * 3_600_000
        # On a settlement hour, wait with backoff (3/5/7/10/20s, max 45s) for Binance to publish the new settlement row
        if iv_ms > 0 and h1_close_ms % iv_ms == 0 and int(settled[-1]['fundingTime']) < h1_close_ms - 60_000:
            waited = 0.0
            for dly in delays:
                time.sleep(dly); waited += dly
                settled = _load_settled()
                if settled and int(settled[-1]['fundingTime']) >= h1_close_ms - 60_000:
                    log.info('Dual funding %s: baris settlement terbit setelah tunggu %.0f dtk', sym, waited)
                    break
            if not settled or int(settled[-1]['fundingTime']) < h1_close_ms - 60_000:
                log.warning('Dual funding %s ditunda: baris settlement %d belum terbit setelah %.0f dtk (fail-closed)', sym, h1_close_ms, waited)
                return None, None
        last_s = settled[-1]
        last_settle_ms = int(last_s['fundingTime'])
        if h1_close_ms - last_settle_ms > (iv_h + 1.0) * 3_600_000: return None, None
        f_set = float(last_s['fundingRate'])
        p_rows = getter('/fapi/v1/premiumIndexKlines', {'symbol': sym, 'interval': '1h', 'limit': 12, 'endTime': h1_close_ms - 1})
        f_cur = compute_current_funding(p_rows or [], last_settle_ms, h1_close_ms, iv_h)
        if f_cur is None: return None, None
        return f_set, f_cur
    except Exception as e:
        log.warning('Dual funding %s gagal (fail-closed): %s', sym, e)
        return None, None


def ob_detect(h1):
    """Order block setups whose limit order may start NOW, on closed H1 candles (oldest first, last row = the candle that just closed).
    Rule = research btc_intraday_claude/ob_fix.py (look-ahead-free): a candle j (the last or the one before) closes beyond the most recent
    fractal-3 swing confirmed before it (BOS: BUY close > swing high, previous close <= it; SELL mirrored); the order block is the last
    opposite-colour candle among the 6 before j (zone = its BODY); the move must leave a fair value gap whose third candle is at most j+1;
    the limit only exists after max(j, FVG third candle) has closed, and that candle must be the last one. A touch of the zone or a close
    beyond its far side before then kills the setup. Returns dicts: side (1 BUY / -1 SELL), top, bot, entry (zone middle), ob_ts, bos_ts."""
    n = len(h1)
    if n < 40: return []
    o = [r[1] for r in h1]; h = [r[2] for r in h1]; l = [r[3] for r in h1]; c = [r[4] for r in h1]
    w = OB_W
    def swing(j, side):                       # most recent swing confirmed by candle j-1 (pivot p with p + w <= j - 1)
        for p in range(j - 1 - w, w - 1, -1):
            seg = h[p - w:p + w + 1] if side > 0 else l[p - w:p + w + 1]
            if (side > 0 and h[p] == max(seg)) or (side < 0 and l[p] == min(seg)): return h[p] if side > 0 else l[p]
        return None
    out = []
    for j in (n - 1, n - 2):
        for side in (1, -1):
            lvl = swing(j, side)
            if lvl is None: continue
            if not ((side > 0 and c[j] > lvl and c[j - 1] <= lvl) or (side < 0 and c[j] < lvl and c[j - 1] >= lvl)): continue
            ob = next((q for q in range(j - 1, max(j - 7, 0), -1) if (side > 0 and c[q] < o[q]) or (side < 0 and c[q] > o[q])), -1)
            if ob < 1: continue
            fq = next((q for q in range(ob + 1, min(j + 1, n - 1)) if (side > 0 and l[q + 1] > h[q - 1]) or (side < 0 and h[q + 1] < l[q - 1])), -1)
            if fq < 0 or max(j, fq + 1) != n - 1: continue
            top, bot = max(o[ob], c[ob]), min(o[ob], c[ob])
            if not top > bot: continue
            dead = any((side > 0 and (l[q] <= top or c[q] < bot)) or (side < 0 and (h[q] >= bot or c[q] > top)) for q in range(j + 1, n))
            if dead: continue
            out.append({'side': side, 'top': top, 'bot': bot, 'entry': (top + bot) / 2, 'ob_ts': h1[ob][0], 'bos_ts': h1[j][0]})
    return out


def x1b_btc_trigger(h1, d1):
    """P12B (BIGB) trigger on BTCUSDT for the LAST closed H1 candle: D1 close > EMA50(D1), H1 close > EMA200(H1),
    and 2h return >= 1.4%. Cooldown (4h) is enforced by caller. Returns (r2, r24) or None."""
    if len(h1) < 210 or len(d1) < 55: return None
    c = [r[4] for r in h1]
    r2 = c[-1] / c[-3] - 1
    if r2 < X1B_TRIG: return None
    d1c = [r[4] for r in d1]
    if not (d1c[-1] > ema_last(d1c, 50) and c[-1] > ema_last(c, 200)): return None
    r24 = c[-1] / c[-25] - 1 if len(c) >= 26 else 0.0
    return r2, r24


def btc_retail_crowded(at_ms):
    """P12B retail filter (B3): True when the BTC ALL-ACCOUNT long/short ratio (latest 5m row stamped <= at_ms - 5 min) is ABOVE
    its 30-day mean (hourly rows stamped in [at_ms - 30 d, at_ms - 5 min]) = research btc_acct_ls_z30d > 0.
    Returns (crowded, now, mean); crowded is False when the data cannot be read (never blocks on an error)."""
    url = PUB + '/futures/data/globalLongShortAccountRatio'
    end = at_ms - 300_000
    try:
        now = [x for x in requests.get(url, params={'symbol': 'BTCUSDT', 'period': '5m', 'limit': 3, 'endTime': end}, timeout=8).json() if int(x['timestamp']) <= end]
        h = requests.get(url, params={'symbol': 'BTCUSDT', 'period': '1h', 'limit': 500, 'endTime': end}, timeout=8).json()
        if h: h = requests.get(url, params={'symbol': 'BTCUSDT', 'period': '1h', 'limit': 500, 'endTime': int(h[0]['timestamp']) - 1}, timeout=8).json() + h
        vals = {int(x['timestamp']): float(x['longShortRatio']) for x in h if at_ms - 30 * 86_400_000 <= int(x['timestamp']) <= end}
        if not now or end - int(now[-1]['timestamp']) > 3_600_000 or len(vals) < 100: return False, None, None
        v, mean = float(now[-1]['longShortRatio']), sum(vals.values()) / len(vals)
        return v > mean, v, mean
    except (requests.RequestException, ValueError, KeyError, TypeError) as e:
        log.warning('L/S ritel BTC tidak terbaca: %s', e); return False, None, None


def strat_of(p):
    return p.get('strat') or ('btc' if p.get('side') == 'BUY' else 'snr')


def entry_candle(p):
    """15-minute close a position was opened on; positions taken over by --sync or from an old version only know the time of the fill"""
    return int(p.get('sig_t') or 0) or int(p.get('opened') or 0) // M15 * M15


def closed_klines(api, sym, interval, limit, now_s, end_ms=None):
    params = {'symbol': sym, 'interval': interval, 'limit': limit}
    if end_ms is not None: params['endTime'] = int(end_ms)
    rows = api.get('/fapi/v1/klines', params)
    return [[int(r[0]) // 1000, float(r[1]), float(r[2]), float(r[3]), float(r[4]), float(r[7]), float(r[10]) if len(r) > 10 else 0.0] for r in rows if int(r[6]) // 1000 < now_s]


def closed_klines_paged(api, sym, interval, total, now_s):
    """Fetch >1500 closed klines (oldest first) using Binance endTime pagination (max 1500 per call)."""
    out = []; end_ms = None
    while len(out) < total:
        lim = min(1500, total - len(out) + (1 if end_ms is None else 0))
        params = {'symbol': sym, 'interval': interval, 'limit': lim}
        if end_ms is not None: params['endTime'] = int(end_ms)
        rows = api.get('/fapi/v1/klines', params)
        if not rows: break
        batch = [[int(r[0]) // 1000, float(r[1]), float(r[2]), float(r[3]), float(r[4]), float(r[7]), float(r[10]) if len(r) > 10 else 0.0] for r in rows if int(r[6]) // 1000 < now_s]
        if not batch: break
        out = batch + out
        if len(out) >= total or len(rows) < lim: break
        nxt_end = batch[0][0] * 1000 - 1
        if end_ms is not None and nxt_end >= end_ms: break
        end_ms = nxt_end
        time.sleep(0.04)
    seen = {}; dedup = []
    for row in out:
        if row[0] not in seen:
            seen[row[0]] = True; dedup.append(row)
    dedup.sort(key=lambda r: r[0])
    return dedup[-total:]


# ---------- helpers ----------
def is_margin_err(e):
    return '-2019' in str(e) or 'argin is insufficient' in str(e)


def order_unsure(e):
    """The order may be filled although the answer was an error: no connection, an answer without a code (gateway), or Binance itself does not know."""
    return any(x in str(e) for x in ('koneksi gagal', ': None ', ': -1000 ', ': -1001 ', ': -1006 ', ': -1007 '))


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
    return report(cfg, {'event': 'info', 'text': text, 'level': level})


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


_TOP_CACHE = {'at_ms': 0, 'val': None}
_D2_CACHE = {'at_ms': 0, 'val': None}


def confirm_shadow_enrich(sym, at_ms, out):
    """Post-order shadow enrichment (OI 24h, 4h & 1h Spot vs Perp TBR divergence for BOTH legs).
    Runs AFTER burst entries complete so slow shadow-only network calls never delay market order fills."""
    g = lambda path, params: pub_get(path, params, timeout=6, tries=1, urgent=True)
    def last(path, sym_, end_ms, key, max_age_ms=6 * 3_600_000):
        rows = [x for x in g(path, {'symbol': sym_, 'period': '5m', 'limit': 3, 'endTime': end_ms - 1}) if int(x['timestamp']) < end_ms]
        if not rows or end_ms - int(rows[-1]['timestamp']) > max_age_ms: return None
        return float(rows[-1][key])
    if out.get('side', 'SELL') == 'SELL':
        try:
            a, b = last('/futures/data/openInterestHist', sym, at_ms, 'sumOpenInterest'), last('/futures/data/openInterestHist', sym, at_ms - 24 * 3_600_000, 'sumOpenInterest')
            if a and b: out['oi24'] = a / b - 1
        except Exception as e: log.warning('Konfirmasi OI %s gagal: %s', sym, e)
    try:
        pk = [x for x in g('/fapi/v1/klines', {'symbol': sym, 'interval': '1h', 'endTime': at_ms - 1, 'limit': 5}) if int(x[6]) < at_ms][-4:]
        sr = requests.get('https://data-api.binance.vision/api/v3/klines', params={'symbol': sym, 'interval': '1h', 'endTime': at_ms - 1, 'limit': 5}, timeout=6)
        if sr.ok and len(pk) == 4:
            sk = [x for x in sr.json() if int(x[6]) < at_ms][-4:]
            pv, ptb = sum(float(x[5]) for x in pk), sum(float(x[9]) for x in pk)
            sv, stb = sum(float(x[5]) for x in sk), sum(float(x[9]) for x in sk)
            if len(sk) == 4 and pv > 0 and sv > 0:
                out['spot_div'] = (stb / sv) - (ptb / pv)
            if sk and float(pk[-1][5]) > 0 and float(sk[-1][5]) > 0:
                out['spot_div1'] = (float(sk[-1][9]) / float(sk[-1][5])) - (float(pk[-1][9]) / float(pk[-1][5]))
    except Exception: pass
    if out.get('side', 'SELL') == 'SELL':
        oi = out.get('oi24')
        out['oi_ok'] = oi is not None and oi <= -0.06
        out['score'] = int(bool(out.get('d2_ok'))) + int(out['oi_ok'])
    return out


def confirm_snapshot(sym, side, at_ms, include_shadow=True):
    """Confirmation data at the signal (10 Dec 2026). With confirm_live on, confirm_weight() turns it into skip / risk weight.
    Same definitions as the research (confirm_lab + confirm_lab_gemini), only data stamped before the H1 close:
      top  = BTC top-trader long/short POSITION ratio (= sum_toptrader_long_short_ratio in Binance metrics); SELL ok when >= 1.15
      d2   = BTC perp delta% over the 12 closed 5m candles before the H1 close = (2*taker_buy - volume) / volume
             SELL ok when <= -8%, BUY ok when >= +10%
      oi24 = coin open interest change over 24h; SELL ok when <= -6% (deferred to post-order when include_shadow=False)
    score = d2 ok + oi24 ok (SELL 0..2, BUY 0..1)."""
    g = lambda path, params: pub_get(path, params, urgent=True)
    def last(path, sym_, end_ms, key, max_age_ms=6 * 3_600_000):
        rows = [x for x in g(path, {'symbol': sym_, 'period': '5m', 'limit': 3, 'endTime': end_ms - 1}) if int(x['timestamp']) < end_ms]
        if not rows or end_ms - int(rows[-1]['timestamp']) > max_age_ms: return None
        return float(rows[-1][key])
    out = {'top': None, 'd2': None, 'oi24': None, 'spot_div': None}
    if _TOP_CACHE['at_ms'] == at_ms and _TOP_CACHE['val'] is not None:
        out['top'] = _TOP_CACHE['val']
    else:
        try:
            out['top'] = last('/futures/data/topLongShortPositionRatio', 'BTCUSDT', at_ms, 'longShortRatio', max_age_ms=30 * 60_000)
            if out['top'] is not None:
                _TOP_CACHE['at_ms'] = at_ms; _TOP_CACHE['val'] = out['top']
        except Exception as e: log.warning('Konfirmasi top trader gagal: %s', e)
    if _D2_CACHE['at_ms'] == at_ms and _D2_CACHE['val'] is not None:
        out['d2'] = _D2_CACHE['val']
    else:
        try:
            k = [x for x in g('/fapi/v1/klines', {'symbol': 'BTCUSDT', 'interval': '5m', 'startTime': at_ms - 2 * 3_600_000, 'endTime': at_ms - 1, 'limit': 30}) if int(x[0]) < at_ms]
            v = sum(float(x[5]) for x in k); tb = sum(float(x[9]) for x in k)
            if len(k) >= 20 and v > 0:
                out['d2'] = (2 * tb - v) / v
                _D2_CACHE['at_ms'] = at_ms; _D2_CACHE['val'] = out['d2']
        except Exception as e: log.warning('Konfirmasi delta BTC gagal: %s', e)
    if side == 'SELL' and include_shadow:
        confirm_shadow_enrich(sym, at_ms, out)
    top, d2, oi = out['top'], out['d2'], out['oi24']
    if side == 'SELL':
        out['top_ok'] = top is not None and top >= 1.15
        out['d2_ok'] = d2 is not None and d2 <= -0.08
        out['oi_ok'] = oi is not None and oi <= -0.06
        out['score'] = int(out['d2_ok']) + int(out['oi_ok']); out['max'] = 2
    else:
        out['d2_ok'] = d2 is not None and d2 >= 0.10
        out['score'] = int(out['d2_ok']); out['max'] = 1
    mk = lambda ok: '✓' if ok else '✗'
    pct = lambda x: '–' if x is None else f"{x * 100:+.1f}%"
    parts = []
    if side == 'SELL': parts.append(f"TopLS BTC {'–' if top is None else f'{top:.2f}'}{mk(out['top_ok'])}")
    parts.append(f"ΔBTC 2j {pct(d2)}{mk(out['d2_ok'])}")
    if side == 'SELL' and include_shadow: parts.append(f"OI 24j {pct(oi)}{mk(out['oi_ok'])}")
    out['text'] = f"Konf: {' '.join(parts)} skor {out['score']}/{out['max']}"
    return out


def confirm_weight(side, c):
    """LIVE confirmation rule (fail-closed on SELL when confirm_live is enabled):
    SELL: skip when BTC top-trader L/S < 1.15 OR unreadable (fail-closed).
    BUY : unchanged (SQZ-A uses its own fail-closed dual funding + TBR + volume gates)."""
    if side == 'SELL' and not c.get('top_ok'): return 0.0
    return 1.0


def shadow_write(at_ms, sym, side, strat, status, c):
    """one line per signal (also skipped / dry-run ones) in confirm_shadow.csv next to the bot"""
    try:
        new = not os.path.exists(SHADOW_FILE)
        with open(SHADOW_FILE, 'a', encoding='utf-8') as f:
            if new: f.write('h1_close_utc,symbol,side,part,status,btc_top_ls,btc_delta_2h,coin_oi_24h,top_ok,score,score_max,weight,spot_perp_div_4h,spot_perp_div_1h,sig_px,sl_px,tp_px,entry_slip_bps,fill_delay_s\n')
            fx = lambda x: '' if x is None else f'{x:.5f}'
            f1 = lambda x: '' if x is None else f'{x:.2f}'
            f.write(','.join([datetime.fromtimestamp(at_ms / 1000, timezone.utc).strftime('%Y-%m-%d %H:%M'), sym, side, STRAT_NAME[strat], status,
                              fx(c.get('top')), fx(c.get('d2')), fx(c.get('oi24')), str(int(bool(c.get('top_ok')))) if side == 'SELL' else '',
                              str(c.get('score', '')), str(c.get('max', '')), str(c.get('w', '')), fx(c.get('spot_div')), fx(c.get('spot_div1')),
                              fx(c.get('sig_px')), fx(c.get('sl_px')), fx(c.get('tp_px')), f1(c.get('entry_slip_bps')), f1(c.get('fill_delay_s'))]) + '\n')
    except OSError as e: log.warning('confirm_shadow.csv tidak bisa ditulis: %s', e)


def ver_tuple(v):
    try: return tuple(int(x) for x in str(v).split('.'))
    except ValueError: return ()


def sig_ok(data, sig):
    """RSA PKCS#1 v1.5 + SHA-256 signature check (pure Python, exact encoding compare)"""
    k = (SIGN_N.bit_length() + 7) // 8
    if len(sig) != k: return False
    m = pow(int.from_bytes(sig, 'big'), 65537, SIGN_N).to_bytes(k, 'big')
    di = bytes.fromhex('3031300d060960864801650304020105000420') + hashlib.sha256(data).digest()
    return hmac.compare_digest(m, b'\x00\x01' + b'\xff' * (k - 3 - len(di)) + b'\x00' + di)


def read_json(path, dflt):
    try:
        with open(path, encoding='utf-8') as f: return json.load(f)
    except (OSError, ValueError): return dflt


def try_update(cfg):
    """download, verify and install a newer signed version. Returns the new version string when installed (caller exits so the
    autostart loop starts the new file), else None. Never touches orders or positions."""
    import base64, re, shutil
    try:
        q = {'t': int(time.time())}
        code = requests.get(UPDATE_URL, params=q, timeout=30).content
        sig = base64.b64decode(requests.get(UPDATE_URL + '.sig', params=q, timeout=30).text.strip())
    except (requests.RequestException, ValueError) as e:
        log.info('Cek update gagal: %s', e); return None
    m = re.search(rb"^BOT_VERSION = '([0-9.]+)'", code, re.M)
    new = m.group(1).decode() if m else ''
    if not new or ver_tuple(new) <= ver_tuple(BOT_VERSION): return None
    if new in read_json(UPDATE_SKIP, []): return None
    if not sig_ok(code, sig):
        log.warning('Update %s DITOLAK: tanda tangan digital tidak cocok (file tidak dipasang).', new); return None
    tmp = os.path.join(HERE, 'snr_bot.new.py')
    with open(tmp, 'wb') as f: f.write(code)
    try:                                                   # the new file must at least start (syntax, imports) before it replaces this one
        r = subprocess.run([sys.executable, tmp, '--selftest'], capture_output=True, text=True, timeout=120)
        ok = r.returncode == 0 and new in r.stdout
    except (OSError, subprocess.SubprocessError): ok = False
    if not ok:
        log.error('Update %s gagal tes mulai, tidak dipasang.', new)
        try: os.remove(tmp)
        except OSError: pass
        return None
    me = os.path.abspath(__file__)
    shutil.copyfile(me, PREV_FILE)
    os.replace(tmp, me)
    with open(UPDATE_MARK, 'w', encoding='utf-8') as f: json.dump({'from': BOT_VERSION, 'to': new, 'at': int(time.time())}, f)
    log.info('Update terpasang: %s -> %s. Bot mulai ulang dalam ±30 detik.', BOT_VERSION, new)
    notify(cfg, f'⬆️ Bot diperbarui otomatis\n{BOT_VERSION} → {new}\nMulai ulang ±30 detik. Posisi terbuka tetap aman dengan SL/TP di Binance.')
    return new


def rollback_if_fresh_update(cfg):
    """called when this version crashes: if it was installed by an update less than 2 h ago, put the previous file back"""
    mk = read_json(UPDATE_MARK, None)
    if not mk or mk.get('to') != BOT_VERSION or time.time() - mk.get('at', 0) > 7200 or not os.path.exists(PREV_FILE): return
    import shutil
    try:
        shutil.copyfile(PREV_FILE, os.path.abspath(__file__))
        skip = read_json(UPDATE_SKIP, [])
        with open(UPDATE_SKIP, 'w', encoding='utf-8') as f: json.dump((skip + [BOT_VERSION])[-20:], f)
        os.remove(UPDATE_MARK)
        log.error('Versi %s error setelah update: kembali ke versi %s.', BOT_VERSION, mk.get('from'))
        notify(cfg, f'↩️ Update dibatalkan\nVersi {BOT_VERSION} error, bot kembali ke {mk.get("from")} dalam ±30 detik.', 'error')
    except OSError as e: log.error('Kembali ke versi lama gagal: %s', e)


def one_at_a_time(fn):
    """The SELL and BUY scans run in parallel: the second caller waits, then finds the answer of the first in the cache."""
    lock = threading.RLock()
    @functools.wraps(fn)
    def run(*a, **k):
        with lock: return fn(*a, **k)
    return run


class Bot:
    def __init__(self, cfg):
        self.cfg, self.api, self.st = cfg, Binance(cfg), load_state()
        self.st.setdefault('positions', {})
        self.st.setdefault('xs_cd', {})
        self.st.setdefault('xb_cd', {})
        self.st.setdefault('pending_limits', {})
        if self.st.get('x1s_watch'):
            self.st['x1s_watch'] = {}          # P12S 2026.12.14.2 is Direct Market SELL (no H1 retest watches)
        self.st['xs_last'] = max([int(self.st.get('xs_last') or 0)] + [entry_candle(p) for p in self.st['positions'].values() if strat_of(p) == 'xs'])      # candle of the last SELL entry
        self.filters = {}
        self.base = {k: (list(v) if isinstance(v, list) else v) for k, v in ((k, cfg.get(k)) for k in self.REMOTE)}   # values from the config file
        self.paused = False; self.ctl_at = 0
        self.liq = {'day': -1, 'syms': [], 'd1_dn': {}, 'd1_up20': {}, 'vol30': {}, 'iv_map': {}}

    def load_symbols(self):
        info = self.api.get('/fapi/v1/exchangeInfo')
        now_ms = int(time.time() * 1000)
        for s in info['symbols']:
            if s.get('contractType') != 'PERPETUAL' or s.get('quoteAsset') != 'USDT' or s.get('status') != 'TRADING': continue
            # E6 (v2026.12.19.1): skip INDEX perps (e.g. ALLUSDT) and contracts expiring/delisting within 7 days
            if s.get('underlyingType', 'COIN') != 'COIN': continue
            dd = int(s.get('deliveryDate') or 0)
            if 0 < dd < now_ms + 7 * 86_400_000: continue
            f = {x['filterType']: x for x in s['filters']}
            self.filters[s['symbol']] = {
                'tick': float(f['PRICE_FILTER']['tickSize']), 'step': float(f['MARKET_LOT_SIZE']['stepSize'] if 'MARKET_LOT_SIZE' in f else f['LOT_SIZE']['stepSize']),
                'minQty': float(f['MARKET_LOT_SIZE']['minQty'] if 'MARKET_LOT_SIZE' in f else f['LOT_SIZE']['minQty']),
                'maxQty': float(f['MARKET_LOT_SIZE']['maxQty'] if 'MARKET_LOT_SIZE' in f else f['LOT_SIZE']['maxQty']),
                'minNotional': float(f.get('MIN_NOTIONAL', {}).get('notional', 5))}
        ex = set(self.cfg['exclude'])
        self.all_coins = [x for x in self.filters if x not in ex and x not in NOT_COINS]
        self.liq['syms'] = [x for x in self.liq['syms'] if x in set(self.all_coins)]

    def load_brackets(self, force=False):
        """Cache /fapi/v1/leverageBracket daily for E2 liquidation-buffer sizing."""
        day = int(time.time()) // 86400
        if not force and getattr(self, '_brk_day', -1) == day and getattr(self, '_brackets', None):
            return self._brackets
        if self.cfg.get('dry_run') or not self.cfg.get('api_key'):
            return getattr(self, '_brackets', {})
        try:
            rows = self.api.get('/fapi/v1/leverageBracket', signed=True)
            if isinstance(rows, list):
                self._brackets = {r['symbol']: r.get('brackets', []) for r in rows if r.get('symbol')}
                self._brk_day = day
        except Exception as e:
            log.warning('leverageBracket gagal dibaca (%s), pakai fallback MMR 2%%.', e)
        return getattr(self, '_brackets', {})

    def tier_mmr_and_maxlev(self, sym, notional):
        """Return (mmr, tier_max_lev) for notional; conservative fallback (0.020, 20) if unknown."""
        brks = getattr(self, '_brackets', None) or {}
        for b in brks.get(sym, []):
            cap = float(b.get('notionalCap') or 0)
            if notional <= cap or cap <= 0:
                return float(b.get('maintMarginRatio') or 0.020), int(b.get('initialLeverage') or 20)
        return 0.020, 20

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

    def equity_snapshot(self):
        """Return (wallet, min(wallet, equity)) so brakes count unrealised losses (E5)."""
        try:
            a = self.api.get('/fapi/v2/account', signed=True)
            w = float(a.get('totalWalletBalance') or 0)
            up = float(a.get('totalUnrealizedProfit') or 0)
            return w, min(w, w + up)
        except Exception:
            w = self.balance()
            return w, w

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
        if items:
            # Deposit/withdrawal changes wallet balance without trading P&L; re-anchor drawdown peak cleanly
            self.st['peak_balance'] = 0; self.st['eq_brake_sent'] = 0
        self.st['cf_since'] = now - 60_000          # small overlap; the website ignores duplicates
        save_state(self.st)

    def risk_usdt(self):
        if self.cfg['risk_mode'] == 'usdt': return float(self.cfg['risk_usdt'])
        if self.cfg['dry_run'] and not self.cfg['api_key']: return 1000 * float(self.cfg['risk_percent']) / 100   # dry run without a key: pretend 1000 USDT
        return self.balance() * float(self.cfg['risk_percent']) / 100

    def risk_text(self):
        return f"${usd(float(self.cfg['risk_usdt']))}" if self.cfg['risk_mode'] == 'usdt' else f"{num(self.cfg['risk_percent'])}% saldo"

    # ----- coins -----
    @one_at_a_time
    def liquid_coins(self, now_s, force=False):
        """liquid USDT perpetual coins (30-day average quote volume >= min_volume_usdt, >= 31 daily bars), refreshed once per UTC day
        at minute :35, between two scans (never stalls an entry scan). Also caches D1<EMA50, D1>EMA20, vol30 and Binance funding intervals."""
        day = now_s // 86400
        if not force and self.liq.get('day') == day: return self.liq['syms']
        if time.monotonic() < getattr(self, '_liq_retry', 0): return self.liq['syms']        # the last try failed a moment ago
        # At 00:00..00:34 UTC, keep yesterday's liquid list so the 00:00, 00:15 and 00:30 entry scans fire immediately; full refresh runs at :35 UTC.
        if not force and self.liq.get('day', -1) >= 0 and (now_s % 3600) < 2100 and self.liq.get('syms'):
            return self.liq['syms']
        try: tick = {t['symbol']: float(t['quoteVolume']) for t in self.api.get('/fapi/v1/ticker/24hr')}
        except RuntimeError as e:
            self._liq_retry = time.monotonic() + (300 if self.liq['syms'] else 60)
            log.warning('Daftar volume tidak terbaca (%s)', e); return self.liq['syms']
        iv_map = dict(self.liq.get('iv_map') or {})
        try:
            fi = requests.get(PUB + '/fapi/v1/fundingInfo', timeout=10)
            if fi.ok:
                iv_map = {str(x['symbol']): float(x['fundingIntervalHours']) for x in fi.json() if x.get('symbol') and x.get('fundingIntervalHours')}
        except Exception as e:
            log.warning('fundingInfo tidak terbaca (%s), memakai fallback interval', e)
        mn = float(self.cfg['min_volume_usdt'])
        cands = [x for x in getattr(self, 'all_coins', []) if tick.get(x, 0) >= 0.25 * mn]
        out = []; d1_dn = {}; d1_up20 = {}; vol30 = {}; errs = 0
        def _fetch_d1(sym):
            d1 = closed_klines(self.api, sym, '1d', D1_LIMIT, now_s)
            if len(d1) < 31: return None
            v30 = sum(r[5] for r in d1[-30:]) / 30.0
            if v30 < mn: return None
            cl = [r[4] for r in d1]
            up20 = bool(cl[-1] > ema_last(cl, 20))
            dn50 = bool(cl[-1] < ema_last(cl, 50)) if len(d1) >= 60 else False
            return sym, v30, dn50, up20
        with ThreadPoolExecutor(max_workers=SCAN_WORKERS) as ex:
            futs = {ex.submit(_fetch_d1, sym): sym for sym in cands}
            for f in as_completed(futs):
                sym = futs[f]
                try:
                    res = f.result()
                    if res:
                        s, v30, dn50, up20 = res
                        out.append(s); vol30[s] = v30; d1_dn[s] = dn50; d1_up20[s] = up20
                except Exception as e:
                    errs += 1; log.warning('%s: %s', sym, e)
        out.sort()
        new = {'day': day, 'syms': out, 'd1_dn': d1_dn, 'd1_up20': d1_up20, 'vol30': vol30, 'iv_map': iv_map}
        if not out or errs > 0.2 * len(cands):                  # a network hiccup must not decide the coin list for a whole day
            log.warning('Daftar koin tidak lengkap (%d dari %d gagal dibaca, %d lolos): dicoba lagi 5 menit lagi', errs, len(cands), len(out))
            self._liq_retry = time.monotonic() + (300 if self.liq['syms'] or out else 60)
            if not self.liq['syms']: self.liq = {**new, 'day': -1}                           # first start: work with what could be read until then
            return self.liq['syms']
        self.liq = new
        log.info('%d koin likuid hari ini (%d D1<EMA50 utk P12S, %d D1>EMA20 utk SQZ-A)',
                 len(out), sum(1 for v in d1_dn.values() if v), sum(1 for v in d1_up20.values() if v))
        return out

    def day_closes(self, sym, now_s, min_bars):
        """While the coin list is still yesterday's: closes of the daily candles up to the day that just ended. None when that day is not published yet,
        the history is short, or the 30-day volume is now under the limit."""
        d1 = closed_klines(self.api, sym, '1d', D1_LIMIT, now_s)
        if len(d1) < min_bars or d1[-1][0] + 86400 != now_s // 86400 * 86400: return None
        if sum(r[5] for r in d1[-30:]) / 30.0 < max(X1S_MIN_VOL, float(self.cfg.get('min_volume_usdt') or 0)): return None
        return [r[4] for r in d1]

    def warn_day(self, key, text):
        """Telegram warning, at most once a day per subject"""
        w = self.st.setdefault('warned', {}); now = int(time.time())
        if now - int(w.get(key) or 0) >= 86400 and notify(self.cfg, text, 'error'): w[key] = now

    def alarm(self, key, text):
        """Urgent Telegram message, at most once in 5 minutes per subject (the rescue of a position without SL runs every 30 seconds)."""
        a = self.__dict__.setdefault('_alarms', {}); now = time.monotonic()
        if now - a.get(key, -1e9) >= 300: a[key] = now; notify(self.cfg, text, 'error')

    def data_ok(self, part, ok):
        """Counts scans in a row without BTC data; the 4th one is reported, so a bot that skips everything does not stay unnoticed."""
        n = self.__dict__.setdefault('_unread', {}); n[part] = 0 if ok else n.get(part, 0) + 1
        if n[part] >= 4: self.warn_day('data_' + part, f'⚠️ {STRAT_NAME[part]}: data BTC tidak terbaca {n[part]} kali berturut-turut\nTidak ada sinyal yang dibuka selama ini. Cek koneksi VPS.')

    @one_at_a_time
    def btc_now(self, now_s, q_close_ts):
        """BTC on 60-minute candles that end at the 15-minute mark q_close_ts: (close, EMA20, EMA50, 24h return). Read once per check; None if unreadable (both parts fail closed)."""
        cache = getattr(self, '_btc_cache', None)
        if cache and cache[0] == q_close_ts: return cache[1]
        try:
            m15 = closed_klines(self.api, 'BTCUSDT', '15m', 1000, now_s)
            if not m15 or m15[-1][0] + M15 != q_close_ts: return None
            cl = [r[4] for r in roll_h1_from_m15(m15)]
            if len(cl) < 100: return None
            res = (cl[-1], ema_last(cl, BTC_H1_EMA_BUY), ema_last(cl, BTC_H1_EMA_SELL), cl[-1] / cl[-25] - 1)
            self._btc_cache = (q_close_ts, res)
            return res
        except Exception as e:
            log.warning('BTC 15m tidak terbaca (%s): sinyal dilewati', e); return None

    @one_at_a_time
    def market_state(self, now_s, h1_close_ts):
        """72h returns of all liquid coins (except BTC) at the last full hour: (median, spread = 75th - 25th percentile, number of coins).
        Cached per hour and read only when there is a signal; None when too few coins are readable (both gates fail closed)."""
        cache = getattr(self, '_mkt_cache', None)
        if cache and cache[0] == h1_close_ts: return cache[1]
        coins = [x for x in self.liquid_coins(now_s) if x != 'BTCUSDT']
        def _r72(sym):
            h1 = closed_klines(self.api, sym, '1h', 80, now_s, end_ms=h1_close_ts * 1000 - 1)
            if not h1 or h1[-1][0] + H1 != h1_close_ts: return None
            c72 = next((r[4] for r in h1 if r[0] == h1[-1][0] - 72 * H1), 0.0)      # by time: one missing candle must not blind the gate for 3 days
            return h1[-1][4] / c72 - 1 if c72 > 0 else None
        out = []
        with ThreadPoolExecutor(max_workers=SCAN_WORKERS) as ex:
            for f in as_completed([ex.submit(_r72, x) for x in coins]):
                try:
                    r = f.result()
                    if r is not None: out.append(r)
                except Exception as e: log.warning('Data pasar 72 jam: %s', e)
        if len(out) < MKT_MIN_COINS or len(out) < 0.7 * len(coins):
            log.warning('Keadaan pasar 72 jam tidak terbaca (%d dari %d koin): sinyal dilewati (fail-closed)', len(out), len(coins))
            self.warn_day('pasar', f'⚠️ Keadaan pasar tidak terbaca ({len(out)} dari {len(coins)} koin)\nAda sinyal yang dilewati demi keamanan. Bot mencoba lagi di candle berikutnya.')
            return None
        res = (quantile(out, 0.5), quantile(out, 0.75) - quantile(out, 0.25), len(out))
        self._mkt_cache = (h1_close_ts, res)
        log.info('Pasar 72 jam: median %+.1f%%, jarak antar koin %.1f%% (%d koin)', res[0] * 100, res[1] * 100, res[2])
        return res

    def due(self, now_s):
        """Both scans start 20 s after every 15-minute close (each close once, remembered in the state). After a restart or a network stop,
        a candle that closed too long ago is not chased. Returns (H1 close, 15m close, new H1 close?, jobs)."""
        hb, qb = now_s // H1 * H1, now_s // M15 * M15
        for k, t in (('last_x1', hb), ('last_q', qb), ('xs_last', qb)):
            if self.st.get(k, 0) > t: self.st[k] = t               # written while the VPS clock was ahead: without this no scan (or no SELL) would start until that time
        new_h = hb > self.st.get('last_x1', 0) and now_s - hb >= 20
        new_q = qb > self.st.get('last_q', self.st.get('last_x1', 0)) and now_s - qb >= 20      # a state of the hourly version has no last_q
        if new_h: self.st['last_x1'] = hb
        if new_q: self.st['last_q'] = qb
        jobs = [('P12S', self.scan_x1s, qb), ('SQZ-A', self.scan_x1b, qb)] if new_q and now_s - qb <= LATE_SCAN else []
        return hb, qb, new_h, jobs

    def nap(self):
        """Seconds to sleep: at most 30, and never past 20 s after the next 15-minute close (Binance clock, so a VPS clock that is off does not delay entries)."""
        t = time.time() + self.api.offset / 1000
        return max(1, min(30, (int(t - 20) // M15 + 1) * M15 + 20 - t))

    # ----- signals (PAIR A: P12S Direct SELL + SQZ-A Direct BUY + Perisai BTC H1 EMA, 100% Market, Pure 1:2, ZERO auto-close) -----
    def scan_x1s(self, now_s, q_close_ts):
        """P12S Direct SELL (2026.12.26) every 15 minutes, on the 2 hours that just closed (NO retest):
        1) BTC 24h return >= -5% AND BTC close < EMA50 on 60-minute candles (fail-closed if unreadable).
        2) Altcoin >= $20M/day, D1 < EMA50, not in 4h persisted cooldown.
        3) The 2 hours as one strong red candle (body >= 0.9 ATR14(H4), body/range >= 0.45) closing below the lowest low of the 24 hours before them.
        4) Dual funding gate >= 0 at the last full hour (settled >= 0 AND self-computed current >= 0, FAIL-CLOSED).
        5) The market is not asleep: spread of the 72h returns of liquid coins >= 4.5% (fail-closed).
        6) The big accounts of this coin are clearly long: top-trader account ratio >= 2.5 (fail-closed). A coin that fails here starts its cooldown too, as in the backtest.
        7) Direct Market SELL, SL = entry + 1.2*ATR14(H4) (1.5%..4.29%), TP = 2.0R, ranked by body/ATR descending; open_signals keeps 2 hours between two SELL entries."""
        if not self.cfg.get('xs_enabled') or int(self.cfg.get('max_xs_positions') or 0) <= 0: return []
        full_h = q_close_ts // H1 * H1
        btc = self.btc_now(now_s, q_close_ts)
        if btc is None:
            log.warning('P12S dilewati: BTC tidak terbaca (fail-closed)'); self.data_ok('xs', False)
            return []
        self.data_ok('xs', True)
        if btc[3] < -X1S_BTC_DROP:
            if q_close_ts == full_h: log.info('P12S ditahan: BTC turun %.1f%% dalam 24 jam (batas -%.0f%%)', btc[3] * 100, X1S_BTC_DROP * 100)
            return []
        if btc[0] >= btc[2]:
            if q_close_ts == full_h: log.info('P12S ditahan: BTC %.2f di atas EMA50 H1 (%.2f)', btc[0], btc[2])
            return []
        coins = self.liquid_coins(now_s)
        day = now_s // 86400
        same_day = self.liq.get('day') == day
        d1_dn = self.liq.get('d1_dn', {})
        vol30 = self.liq.get('vol30', {})
        iv_map = self.liq.get('iv_map', {})
        xs_cd = self.st.setdefault('xs_cd', {})
        for k in [k for k, t in xs_cd.items() if q_close_ts - int(t) > 48 * H1]: del xs_cd[k]

        targets = []
        for sym in coins:
            if sym == 'BTCUSDT': continue
            if vol30 and vol30.get(sym, 0.0) < X1S_MIN_VOL: continue
            if same_day and not d1_dn.get(sym): continue
            if q_close_ts - int(xs_cd.get(sym) or 0) < X1S_CD_H * H1: continue
            targets.append(sym)

        def _check_xs(sym):
            quick = closed_klines(self.api, sym, '15m', X1S_M15_QUICK, now_s)
            if not quick or quick[-1][0] + M15 != q_close_ts or not x1s_break(quick): return None
            if not same_day:                                       # before the long history, which costs five times the request weight
                d1 = self.day_closes(sym, now_s, 60)
                if not d1 or not d1[-1] < ema_last(d1, 50): return None
            m15 = closed_klines(self.api, sym, '15m', X1S_M15_FULL, now_s)
            if not m15 or m15[-1][0] + M15 != q_close_ts: return None
            sig = x1s_signal(m15)
            if not sig: return None
            atr4, body_atr, lvl = sig
            cl = m15[-1][4]
            sl = cl + X1S_SLK * atr4
            sl_frac = (sl - cl) / cl
            if sl_frac > X1S_SL_MAX:
                log.info('P12S %s dilewati: jarak SL %.3f%% di atas batas %.3f%%', sym, sl_frac * 100, X1S_SL_MAX * 100)
                return None
            # Start 4h coin cooldown on every shape-valid breakdown (even if rejected by dual funding)
            # to prevent late chase re-entries 1-3h later (2-Lab audit: PF 1.58 -> 1.63, DD 40.0R -> 33.6R, IS & OOS both improved).
            if sl_frac < X1S_SL_MIN:
                log.info('P12S %s dilewati: jarak SL %.3f%% terlalu dekat (< %.1f%%) · jeda 4 jam dimulai', sym, sl_frac * 100, X1S_SL_MIN * 100)
                return 'cd_only', sym, None
            f_set, f_cur = dual_funding_check(sym, full_h * 1000, iv_map)
            if f_set is None or f_cur is None or f_set < 0 or f_cur < 0:
                log.info('P12S %s dilewati dual funding (settled=%s, cur=%s) · jeda 4 jam dimulai', sym,
                         'None' if f_set is None else f'{f_set*100:+.4f}%', 'None' if f_cur is None else f'{f_cur*100:+.4f}%')
                return 'cd_only', sym, None
            big = account_ratio(sym, q_close_ts * 1000, top=True)
            if big is None or big < XS_TOP_MIN:
                log.info('P12S %s dilewati: rasio trader besar koin ini %s (perlu ≥ %.1f) · jeda 4 jam dimulai', sym, 'tidak terbaca' if big is None else f'{big:g}', XS_TOP_MIN)
                return 'cd_only', sym, None
            return body_atr, sym, (sym, 'SELL', sl, cl, lvl, 'xs', {'rr': X1S_RR, 'f_set': f_set, 'f_cur': f_cur, 'big': big})

        cands = []
        cd_syms = []
        if targets:
            with ThreadPoolExecutor(max_workers=SCAN_WORKERS) as ex:
                futs = {ex.submit(_check_xs, sym): sym for sym in targets}
                for f in as_completed(futs):
                    sym = futs[f]
                    try:
                        res = f.result()
                        if not res: continue
                        if res[0] == 'cd_only':
                            cd_syms.append(res[1])
                        else:
                            cands.append(res)
                            cd_syms.append(res[1])
                    except Exception as e:
                        log.warning('P12S scan %s: %s', sym, e)
        cands.sort(key=lambda x: (-x[0], x[1]))
        for sym in cd_syms:
            xs_cd[sym] = q_close_ts
        if cd_syms: save_state(self.st)
        if cands:
            mkt = self.market_state(now_s, full_h)
            if mkt is None or mkt[1] < XS_CALM:
                log.info('P12S ditahan: %s, %d sinyal dilewati', 'keadaan pasar tidak terbaca' if mkt is None else f'pasar terlalu tenang (jarak antar koin {mkt[1]*100:.1f}% < {XS_CALM*100:.1f}%)', len(cands))
                return []
        return [x[2] for x in cands]

    def scan_x1b(self, now_s, q_close_ts):
        """SQZ-A Direct BUY (2026.12.25) every 15 minutes, on the 60 minutes that just closed (NO retest):
        1) BTC close > EMA20 on the same 60-minute candles (fail-closed if unreadable).
        2) Altcoin >= $20M/day, D1 > EMA20, not in 4h persisted cooldown.
        3) Close > high of the 6 hours before, green body/range >= 45%, volume >= 2.0x (168h mean incl. current bar), taker buy ratio >= 53%.
        4) Close at most 2% under the 20-day high, OR account long/short ratio <= 0.6 (the crowd is short; unreadable = no).
        5) Dual funding gate <= 0 at the last full hour (settled <= 0 AND self-computed current <= 0, FAIL-CLOSED).
        6) The market has not run hot (median 72h return of liquid coins < 7%) and is not wild (their 72h spread < 8%), fail-closed.
        7) Rank by volume surge, take Top-8, Direct Market BUY, SL = entry - 2.0*ATR14(H1) (0.4%..12%), Pure TP 2.0R."""
        if not self.cfg.get('xb_enabled') or int(self.cfg.get('max_xb_positions') or 0) <= 0: return []
        full_h = q_close_ts // H1 * H1
        btc = self.btc_now(now_s, q_close_ts)
        if btc is None:
            log.warning('SQZ-A dilewati: BTC EMA20 tidak terbaca (fail-closed)'); self.data_ok('xb', False)
            return []
        self.data_ok('xb', True)
        if btc[0] <= btc[1]:
            if q_close_ts == full_h: log.info('SQZ-A ditahan: BTC %.2f di bawah EMA20 H1 (%.2f)', btc[0], btc[1])
            return []
        coins = self.liquid_coins(now_s)
        day = now_s // 86400
        same_day = self.liq.get('day') == day
        d1_up20 = self.liq.get('d1_up20', {})
        vol30 = self.liq.get('vol30', {})
        iv_map = self.liq.get('iv_map', {})
        xb_cd = self.st.setdefault('xb_cd', {})
        for k in [k for k, t in xb_cd.items() if q_close_ts - int(t) > 48 * H1]: del xb_cd[k]

        sqz_min_vol = max(20_000_000.0, float(self.cfg.get('min_volume_usdt', 20_000_000)))
        targets = []
        for sym in coins:
            if sym == 'BTCUSDT': continue
            if vol30 and vol30.get(sym, 0.0) < sqz_min_vol: continue
            if same_day and not d1_up20.get(sym): continue
            if q_close_ts - int(xb_cd.get(sym) or 0) < SQZ_CD_H * H1: continue
            targets.append(sym)

        def _check_xb(sym):
            quick = closed_klines(self.api, sym, '15m', SQZ_M15_QUICK, now_s)
            if not quick or quick[-1][0] + M15 != q_close_ts or not sqza_quick_ok(quick): return None
            m15 = closed_klines_paged(self.api, sym, '15m', SQZ_M15_FULL, now_s)
            if not m15 or m15[-1][0] + M15 != q_close_ts: return None
            h1 = roll_h1_from_m15(m15)
            sig = sqza_h1_signal(h1)
            if not sig: return None
            atr1, vs1, tbr1, lvl, sl = sig
            cl = h1[-1][4]
            if not same_day:
                d1 = self.day_closes(sym, now_s, 31)
                if not d1 or not d1[-1] > ema_last(d1, 20): return None
            d20 = near_20d_high(h1); ls = None
            if d20 is None or d20 <= SQZ_D20_NEAR:
                ls = account_ratio(sym, q_close_ts * 1000)
                if ls is None or ls > SQZ_LS_MAX:
                    log.info('SQZ-A %s dilewati: %s dan rasio akun %s (perlu ≤ %.1f)', sym, 'riwayat 20 hari belum cukup' if d20 is None else f'{abs(d20)*100:.1f}% di bawah puncak 20 hari',
                             '–' if ls is None else f'{ls:.2f}', SQZ_LS_MAX)
                    return None
            f_set, f_cur = dual_funding_check(sym, full_h * 1000, iv_map)
            if f_set is None or f_cur is None or f_set > 0 or f_cur > 0:
                log.info('SQZ-A %s dilewati dual funding (settled=%s, cur=%s)', sym,
                         'None' if f_set is None else f'{f_set*100:+.4f}%', 'None' if f_cur is None else f'{f_cur*100:+.4f}%')
                return None
            br1 = (cl - h1[-1][1]) / max(1e-12, h1[-1][2] - h1[-1][3])
            return vs1, sym, (sym, 'BUY', sl, cl, lvl, 'xb', {'rr': SQZ_RR, 'vs1': vs1, 'tbr1': tbr1, 'br1': br1, 'f_set': f_set, 'f_cur': f_cur, 'd20': d20, 'ls': ls})

        ranked = []
        if targets:
            with ThreadPoolExecutor(max_workers=SCAN_WORKERS) as ex:
                futs = {ex.submit(_check_xb, sym): sym for sym in targets}
                for f in as_completed(futs):
                    sym = futs[f]
                    try:
                        res = f.result()
                        if res: ranked.append(res)
                    except Exception as e:
                        log.warning('SQZ-A scan %s: %s', sym, e)
        ranked.sort(key=lambda x: (-x[0], x[1]))
        top = ranked[:SQZ_TOPK]
        for _, sym, _ in top:
            xb_cd[sym] = q_close_ts
        if top:
            save_state(self.st)
            mkt = self.market_state(now_s, full_h)
            if mkt is None or mkt[0] >= XB_HOT or mkt[1] >= XB_WILD:
                log.info('SQZ-A ditahan: %s, %d sinyal dilewati', 'keadaan pasar tidak terbaca' if mkt is None else f'pasar sudah naik terlalu tinggi (median 72 jam {mkt[0]*100:+.1f}% ≥ {XB_HOT*100:.0f}%)' if mkt[0] >= XB_HOT
                         else f'pasar terlalu liar (jarak antar koin {mkt[1]*100:.1f}% ≥ {XB_WILD*100:.0f}%)', len(top))
                return []
        return [x[2] for x in top]

    # ----- OB: order block H1 with a resting limit at the zone middle (bot 2026.12.12.3) -----
    def ob_on(self):
        return bool(self.cfg.get('ob_enabled')) and int(self.cfg.get('max_ob_positions') or 0) > 0

    def ob_counts(self):
        n = {1: 0, -1: 0}
        for v in self.st['positions'].values():
            if strat_of(v) == 'ob': n[1 if v.get('side') == 'BUY' else -1] += 1
        return n

    def ob_brake(self):
        """the reason new OB orders must not rest ('' = none): paused, loss-streak brake, balance brake"""
        if self.paused: return 'dijeda dari website'
        mx = int(self.cfg.get('max_loss_streak') or 0)
        if mx > 0 and self.st.get('loss_streak', 0) >= mx: return 'rem kalah beruntun'
        stop = float(self.cfg.get('stop_balance_usdt') or 0)
        if stop > 0 and not self.cfg['dry_run']:
            try:                                                   # cached 60 s: this runs every 3 s while limits rest
                if time.time() - getattr(self, 'ob_bal_at', 0) > 60: self.ob_bal = self.balance(); self.ob_bal_at = time.time()
                bal = self.ob_bal
                if bal < stop: return f'rem saldo ({bal:.2f} < {stop:.0f})'
            except RuntimeError: return 'saldo tidak terbaca'
        return ''

    def ob_cancel_order(self, sym, s, why):
        """cancel the resting limit of a setup that has NOT filled (and an SL, if one was placed)"""
        if s.get('order_id') and not self.cfg['dry_run']:
            try: self.api.delete('/fapi/v1/order', {'symbol': sym, 'orderId': s['order_id']})
            except RuntimeError as e: log.warning('OB %s: batal order gagal (%s)', sym, e)
            if s.get('sl_id'):
                try: self.api.delete('/fapi/v1/algoOrder', {'algoId': s['sl_id']})
                except RuntimeError as e: log.warning('OB %s: batal SL gagal (%s)', sym, e)
        if s.get('order_id'): log.info('OB %s: limit dibatalkan (%s)', sym, why)
        s['order_id'] = None; s['sl_id'] = None

    def ob_drop(self, sym, why):
        s = self.st.get('ob_setups', {}).pop(sym, None)
        if not s: return
        if s.get('filled'):
            if s.get('order_id') and not self.cfg['dry_run']:            # partly filled: cancel what is left, the position keeps its SL/TP
                try: self.api.delete('/fapi/v1/order', {'symbol': sym, 'orderId': s['order_id']})
                except RuntimeError: pass
        else:
            self.ob_cancel_order(sym, s, why)
        log.info('OB %s: setup selesai (%s)', sym, why)

    def ob_cancel_all(self, why):
        for sym in list(self.st.get('ob_setups', {})): self.ob_drop(sym, why)
        save_state(self.st)

    def scan_ob(self, now_s, hb):
        """every H1 close: end setups whose zone was touched (the limit only lives until the end of the first touching candle, like the
        backtest), was closed through or is older than 72 H1 candles; find new setups on liquid coins in their D1 EMA50 direction; then
        place / cancel the resting limits (04:00-08:00 UTC none, max per side, max total)."""
        setups = self.st.setdefault('ob_setups', {}); used = self.st.setdefault('ob_used', {})
        self.ob_poll()                                           # book fills of the last seconds before ending touched setups
        if not self.ob_on():
            if setups: self.ob_cancel_all('OB dimatikan')
            self.ob_report(now_s)
            return
        coins = self.liquid_coins(now_s); liq = set(coins); d1_dn = self.liq.get('d1_dn', {})
        busy = set(self.st['positions']) | set(self.st.get('pending_limits') or {})
        new = 0
        for sym in list(dict.fromkeys(list(setups) + coins)):
            try:
                h1 = closed_klines(self.api, sym, '1h', OB_H1_N, now_s)
            except Exception as e:
                log.warning('OB %s: %s', sym, e); continue
            if not h1 or h1[-1][0] + H1 != hb: continue
            last = h1[-1]; s = setups.get(sym)
            if s:
                side = s['side']
                touched = (side > 0 and last[3] <= s['top']) or (side < 0 and last[2] >= s['bot'])
                dead = (side > 0 and last[4] < s['bot']) or (side < 0 and last[4] > s['top'])
                old = last[0] > s['bos_ts'] + OB_LIFE_H * H1
                if s.get('filled') or touched or dead or old:
                    self.ob_drop(sym, 'terisi' if s.get('filled') else 'zona tersentuh' if touched else 'ditembus' if dead else 'kedaluwarsa')
                continue
            if sym in busy or sym not in liq: continue
            for z in ob_detect(h1):
                key = f"{sym}:{z['ob_ts']}:{z['side']}"
                if key in used: continue
                used[key] = hb
                if sym not in d1_dn or d1_dn[sym] != (z['side'] < 0): continue      # D1 close vs EMA50 must agree with the side
                sd = OB_SLK * wilder(h1[:-1], 14)[-1]
                if not (sd > 0 and OB_SL_MIN <= sd / z['entry'] <= OB_SL_MAX): continue
                setups[sym] = {**z, 'sd': sd, 'created': hb, 'order_id': None, 'sl_id': None, 'filled': False}
                new += 1
                log.info('OB %s %s: order block %s..%s, limit %s, SL %.2f%%', 'BUY' if z['side'] > 0 else 'SELL', sym, z['bot'], z['top'], z['entry'], sd / z['entry'] * 100)
                break
            time.sleep(0.03)
        for k in [k for k, t in used.items() if t < hb - 10 * 86400]: del used[k]
        save_state(self.st)
        log.info('OB: %d setup baru, %d setup aktif', new, len(setups))
        self.ob_place(now_s)
        self.ob_report(now_s)

    def ob_place(self, now_s):
        """put / pull the resting limits: none 04:00-08:00 UTC or while braked; a side with max_ob_side positions or the total at
        max_ob_positions gets its orders cancelled (placed again when a slot frees)"""
        setups = self.st.get('ob_setups', {})
        if not setups: return
        if not self.ob_on():              # OB switched off on the website: pull every resting limit now, not at the next H1 scan
            if any(s.get('order_id') and not s.get('filled') for s in setups.values()): self.ob_cancel_all('OB dimatikan'); save_state(self.st); self.ob_report(now_s)
            return
        if not self.st.get('ob_sl10'):    # once (.8): unfilled setups move from SL 1.5 ATR to 1.0 ATR; a resting limit is re-placed with the new size
            for k, s in list(setups.items()):
                if s.get('filled'): continue
                s['sd'] = s['sd'] / 1.5 * OB_SLK; s.pop('sl_px', None)
                if not (OB_SL_MIN <= s['sd'] / s['entry'] <= OB_SL_MAX): self.ob_cancel_order(k, s, 'SL 1,0 ATR di luar 0,25..5%'); setups.pop(k); continue
                if s.get('order_id'): self.ob_cancel_order(k, s, 'SL baru 1,0 ATR')
            self.st['ob_sl10'] = 1
        if not self.st.get('ob_fix6'):     # once: setups that failed only because <= .5 put the SL with the limit (-4509) get another try
            for s in setups.values():
                if s.get('fail') and (not s.get('why') or str(s.get('why')).startswith('SL gagal')): s.pop('fail', None); s.pop('why', None)
            self.st['ob_fix6'] = 1
        hour = ((now_s // 3600) % 24) in OB_SKIP_UTC; brake = self.ob_brake()
        hold = hour or bool(brake)
        n = self.ob_counts(); tot = n[1] + n[-1]
        cap_t = int(self.cfg.get('max_ob_positions') or 0); cap_s = int(self.cfg.get('max_ob_side') or 0)
        for sym, s in list(setups.items()):
            if s.get('filled'): continue
            full = hold or tot >= cap_t or n[s['side']] >= cap_s
            if full: s['why'] = 'jam 04-08 UTC' if hour else brake if brake else 'slot penuh'
            if full and s.get('order_id'): self.ob_cancel_order(sym, s, s['why'])
            elif not full and not s.get('order_id') and not s.get('fail') and now_s >= s.get('wait_until', 0):
                s.pop('why', None); self.ob_put(sym, s, now_s)
        save_state(self.st)
        sig = '|'.join(f"{k}:{bool(v.get('order_id'))}:{v.get('fail', 0)}:{v.get('why', '')}" for k, v in sorted(setups.items()))
        if sig != self.st.get('ob_sig') or now_s - int(self.st.get('ob_rep_at') or 0) >= 300:   # radar: on every change, else every 5 min
            self.st['ob_sig'] = sig; self.ob_report(now_s)

    def ob_free_margin(self, who):
        """cancel the resting OB limit farthest from its price so a P12S/P12B entry gets the margin; it is placed again later
        (after 30 min, or when margin allows). Returns False when no OB limit rests."""
        rest = [(k, s) for k, s in self.st.get('ob_setups', {}).items() if s.get('order_id') and not s.get('filled')]
        if not rest or self.cfg['dry_run']: return False
        def far(k, s):
            try: return abs(float(self.api.get('/fapi/v1/ticker/price', {'symbol': k})['price']) / s['px'] - 1)
            except (RuntimeError, KeyError, TypeError, ValueError, ZeroDivisionError): return 0.0
        k, s = max(rest, key=lambda x: far(*x))
        self.ob_cancel_order(k, s, f'margin untuk {who}')
        s['why'] = f'margin dipakai {who}'; s['wait_until'] = int(time.time()) + 1800
        save_state(self.st); time.sleep(0.3)
        return True

    def ob_put(self, sym, s, now_s=0):
        f = self.filters.get(sym)
        if not f: s['fail'] = 1; s['why'] = 'koin tidak ada di Binance'; return
        side = 'BUY' if s['side'] > 0 else 'SELL'; ex = 'SELL' if side == 'BUY' else 'BUY'
        px = (math.floor if s['side'] > 0 else math.ceil)(s['entry'] / f['tick'] + (1e-9 if s['side'] > 0 else -1e-9)) * f['tick']
        sl = px - s['side'] * s['sd']
        sl = (math.floor if s['side'] > 0 else math.ceil)(sl / f['tick'] + (1e-9 if s['side'] > 0 else -1e-9)) * f['tick']
        risk = self.risk_usdt() * float(self.cfg.get('ob_risk_mult') or 1.0)
        qty = min(step_floor(risk / abs(px - sl), f['step']), f['maxQty'])
        if qty < f['minQty'] or qty * px < f['minNotional']:
            log.info('OB %s: jumlah %.8f di bawah minimum Binance untuk risiko %.2f USDT, dilewati', sym, qty, risk); s['fail'] = 1; s['why'] = 'di bawah minimum Binance'; return
        if self.cfg['dry_run']:
            log.info('[DRY RUN] OB limit %s %s qty %s @ %s SL %s TP %s', side, sym, fmt(qty, f['step']), fmt(px, f['tick']), fmt(sl, f['tick']),
                     fmt(px + s['side'] * OB_RR * abs(px - sl), f['tick'])); s['fail'] = 1; return
        try:
            self.prep_symbol_margin_lev(sym, abs(px - sl) / px)
            o = self.api.post('/fapi/v1/order', {'symbol': sym, 'side': side, 'type': 'LIMIT', 'timeInForce': 'GTC', 'price': fmt(px, f['tick']), 'quantity': fmt(qty, f['step'])})
        except RuntimeError as e:
            if is_margin_err(e):            # margin used up by other orders / positions: try again in an hour
                log.info('OB %s: margin belum cukup untuk limit baru, dicoba lagi 1 jam lagi', sym); s['wait_until'] = (now_s or int(time.time())) + 3600; s['why'] = 'margin belum cukup'; return
            log.error('OB %s: limit gagal: %s', sym, e); s['fail'] = 1; s['why'] = f'limit gagal: {e}'[:90]; return
        # SL + TP go on at the fill (polled every few seconds): Binance refuses a closePosition stop while there is no position (-4509)
        s.update(order_id=o.get('orderId'), px=px, sl_px=sl, qty=qty, sl_id=None)
        log.info('OB %s %s: limit %s qty %s, SL %s dipasang saat terisi (risiko %.2f USDT)', side, sym, fmt(px, f['tick']), fmt(qty, f['step']), fmt(sl, f['tick']), risk)

    def ob_report(self, now_s=None):
        """send the live OB setups to the website radar (compact rows; filled ones are positions and are left out):
        [symbol, side, zone top, zone bottom, limit, SL, TP, status, BOS time] with status l = limit resting, h = held (04-08 UTC / brake /
        slot full), w = waiting for margin, x = not placeable (below Binance minimum / dry run)"""
        now_s = now_s or int(time.time())
        hold = ((now_s // 3600) % 24) in OB_SKIP_UTC
        rows = []
        for sym, s in self.st.get('ob_setups', {}).items():
            if s.get('filled'): continue
            px = s.get('px') or s['entry']; sl = s.get('sl_px') or (px - s['side'] * s['sd']); tp = px + s['side'] * OB_RR * abs(px - sl)
            st = 'l' if s.get('order_id') else 'x' if s.get('fail') else 'w' if now_s < s.get('wait_until', 0) else 'h'
            rows.append([sym, s['side'], round(s['top'], 10), round(s['bot'], 10), round(px, 10), round(sl, 10), round(tp, 10), st, int(s['bos_ts']), str(s.get('why') or '')[:90]])
        self.st['ob_rep_at'] = now_s
        report(self.cfg, {'event': 'ob_setups', 'at': now_s, 'hold': hold, 'err': str(self.st.get('ob_err') or '')[:200], 'items': rows[:150]})

    def ob_poll(self):
        """while limits rest (every ~3 s): a fill gets its SL + TP and becomes a normal position"""
        setups = self.st.get('ob_setups', {})
        if self.cfg['dry_run']: return
        changed = False
        for sym, s in list(setups.items()):
            if not s.get('order_id'): continue
            try: q = self.api.get('/fapi/v1/order', {'symbol': sym, 'orderId': s['order_id']}, signed=True)
            except RuntimeError as e: log.warning('OB %s: status order tidak terbaca (%s)', sym, e); continue
            exq = float(q.get('executedQty') or 0); status = q.get('status')
            if exq > 0:
                if not s.get('filled'): self.ob_filled(sym, s, q, exq)
                elif sym in self.st['positions'] and exq > float(self.st['positions'][sym]['qty']) + 1e-12:
                    self.st['positions'][sym]['qty'] = exq                       # partial fills keep adding until the window ends
                if status in ('FILLED', 'CANCELED', 'EXPIRED'): s['order_id'] = None
                changed = True
            elif status in ('CANCELED', 'EXPIRED', 'REJECTED'):
                log.warning('OB %s: limit %s oleh Binance', sym, status); self.ob_cancel_order(sym, s, status); changed = True
        if changed: save_state(self.st)

    def ob_filled(self, sym, s, q, exq):
        f = self.filters[sym]; side = 'BUY' if s['side'] > 0 else 'SELL'; ex = 'SELL' if side == 'BUY' else 'BUY'
        entry = float(q.get('avgPrice') or 0) or s['px']
        tp = s['px'] + s['side'] * OB_RR * abs(s['px'] - s['sl_px'])
        tp = (math.ceil if s['side'] > 0 else math.floor)(tp / f['tick'] + (-1e-9 if s['side'] > 0 else 1e-9)) * f['tick']
        if not s.get('sl_id'):
            try:
                a = self.api.post('/fapi/v1/algoOrder', {'algoType': 'CONDITIONAL', 'symbol': sym, 'side': ex, 'type': 'STOP_MARKET', 'triggerPrice': fmt(s['sl_px'], f['tick']),
                                                         'closePosition': 'true', 'workingType': 'CONTRACT_PRICE'})
                s['sl_id'] = a.get('algoId')
            except RuntimeError as e:      # e.g. price already beyond the SL: never hold an OB position without a stop
                log.error('OB %s: SL gagal dipasang setelah terisi (%s), sisa limit dibatalkan & posisi ditutup', sym, e)
                try: self.api.delete('/fapi/v1/order', {'symbol': sym, 'orderId': s['order_id']})
                except RuntimeError: pass
                time.sleep(0.5)
                try: exq = max(exq, float(self.api.get('/fapi/v1/order', {'symbol': sym, 'orderId': s['order_id']}, signed=True).get('executedQty') or 0))
                except RuntimeError: pass
                self.close_now(sym, exq, side)
                notify(self.cfg, f'⚠️ {coin(sym)}: SL OB gagal dipasang\n{e}\nPosisi langsung ditutup demi keamanan. Cek app Binance.', 'error')
                self.st.get('ob_setups', {}).pop(sym, None); save_state(self.st); self.ob_report(); return
        tp_id = None
        try:
            b = self.api.post('/fapi/v1/algoOrder', {'algoType': 'CONDITIONAL', 'symbol': sym, 'side': ex, 'type': 'TAKE_PROFIT_MARKET', 'triggerPrice': fmt(tp, f['tick']),
                                                     'closePosition': 'true', 'workingType': 'CONTRACT_PRICE'})
            tp_id = b.get('algoId')
        except RuntimeError as e:
            log.error('OB %s: TP gagal dipasang (%s): posisi tetap dengan SL', sym, e)
            notify(self.cfg, f'⚠️ {coin(sym)}: TP OB gagal dipasang\n{e}\nPosisi tetap terlindungi SL. Pasang TP manual di app Binance.', 'error')
        t = int(time.time()); ticket = f"{sym}-{s['order_id']}"
        self.st['positions'][sym] = {'ticket': ticket, 'side': side, 'strat': 'ob', 'entry': entry, 'sl': s['sl_px'], 'sl0': s['sl_px'], 'tp': tp, 'qty': exq,
                                     'opened': t, 'trim_id': None, 'sl_id': s.get('sl_id'), 'tp_id': tp_id, 'w': float(self.cfg.get('ob_risk_mult') or 1.0), 'expire': None,
                                     'confirm': None}
        s['filled'] = True
        log.info('OB %s %s terisi qty %s @ %s | SL %s | TP %s', side, sym, exq, entry, fmt(s['sl_px'], f['tick']), fmt(tp, f['tick']))
        report(self.cfg, {'event': 'open', 'strategy': 'ob', 'ticket': ticket, 'symbol': sym, 'side': side, 'price': entry, 'sl': s['sl_px'], 'tp': tp, 'lot': exq, 'time': t})
        self.bal_pushed = 0
        self.ob_place(int(time.time()))                       # a side may be full now: pull its other limits
        self.ob_report()

    def open_signals(self, sigs, hb=None):
        """open the signals of one check within the per-part caps, the total cap and the brakes"""
        sigs = [x for p in PARTS for x in sigs if x[5] == p]       # priority: P12S -> P12B
        if not sigs: return
        live = self.positions()
        own = self.st['positions']
        pend = self.st.setdefault('pending_limits', {}); lost = self.st.setdefault('lost', {})
        busy = set(own) | set(pend) | set(lost) | set(self.st.get('ob_setups') or {}) | set(live)
        # every open position on Binance takes a slot of its direction, also one the bot does not know (opened by hand, an older part, an order whose answer got lost)
        n_side = {g: {k for src in (own, pend, lost) for k, v in src.items() if strat_of(v) == g} | {k for k, a in live.items() if (a < 0) == (g == 'xs')} for g in PARTS}
        cap = {p: int(self.cfg.get(f'max_{p}_positions') or 0) if self.cfg.get(f'{p}_enabled') else 0 for p in PARTS}
        gross_max = float(self.cfg.get('gross_r_max') or 0)
        GP = ('xs', 'xb')                                           # the total cap counts positions (not sum of w) so multipliers never silently block SELL
        gross = len(set().union(*n_side.values()))
        stop = float(self.cfg.get('stop_balance_usdt') or 0)
        eq_pct = float(self.cfg.get('equity_stop_pct') or 0)
        cached_wallet = None
        if not self.cfg['dry_run']:
            if stop > 0 or eq_pct > 0:
                cached_wallet, brake_bal = self.equity_snapshot()
                if stop > 0:
                    if brake_bal >= stop: self.st['brake_sent'] = 0
                    if brake_bal < stop:
                        log.error('REM SALDO: saldo efektif %.2f USDT di bawah %.2f, %d sinyal dilewati', brake_bal, stop, len(sigs))
                        if not self.st.get('brake_sent'):
                            notify(self.cfg, f'🛑 Rem saldo aktif\nSaldo efektif ${usd(brake_bal)} di bawah batas ${usd(stop)}.\nBot tidak membuka posisi baru. Posisi terbuka tetap jalan.', 'error')
                            self.st['brake_sent'] = 1; save_state(self.st)
                        return
                if eq_pct > 0 and brake_bal > 0:
                    peak = float(self.st.get('peak_balance') or 0)
                    if cached_wallet > peak:
                        peak = cached_wallet; self.st['peak_balance'] = peak; save_state(self.st)
                    floor = peak * (1.0 - eq_pct / 100.0)
                    if brake_bal >= floor: self.st['eq_brake_sent'] = 0
                    else:
                        dd_pct = (peak - brake_bal) / peak * 100.0
                        log.error('REM DRAWDOWN %.1f%%: saldo efektif %.2f USDT di bawah batas %.2f (puncak %.2f), %d sinyal dilewati', dd_pct, brake_bal, floor, peak, len(sigs))
                        if not self.st.get('eq_brake_sent'):
                            notify(self.cfg, f'🛑 Rem drawdown {eq_pct:.0f}% aktif\nSaldo efektif ${usd(brake_bal)} turun {dd_pct:.1f}% dari puncak ${usd(peak)} (batas ${usd(floor)}).\nBot tidak membuka posisi baru. Evaluasi sebelum --reset.', 'error')
                            self.st['eq_brake_sent'] = 1; save_state(self.st)
                        return
            else:
                try: cached_wallet = self.balance()
                except Exception as e: log.warning('Baca saldo burst gagal: %s', e)
        if self.paused:
            log.info('JEDA dari website: %d sinyal dilewati.', len(sigs)); return
        mx = int(self.cfg.get('max_loss_streak') or 0)
        if mx > 0 and self.st.get('loss_streak', 0) >= mx:
            log.error('REM KALAH BERUNTUN aktif (%d SL berturut-turut): %d sinyal dilewati. Lanjut: python snr_bot.py --reset', self.st['loss_streak'], len(sigs)); return
        at_ms = int((hb if hb else time.time() // H1 * H1) * 1000); btc_cf = None
        post_tasks = []   # E3 fast-path: defer report(), shadow enrichment, and CSV writes until ALL burst orders finish!
        for sym, side, sl, close, level, strat, meta in sigs:
            if sym in busy: continue
            late = int(time.time() + self.api.offset / 1000) - hb if hb else 0
            if late > LATE_SCAN + 120: log.warning('Sinyal tersisa dilewati: sudah %d menit setelah candle tutup', late // 60); break      # a request limit made the bot wait
            nm = STRAT_NAME[strat]
            # one BTC move breaks many coins at once: the strongest goes in, the others wait for the next move. An order whose answer got lost may be open, so it counts too
            if strat == 'xs' and at_ms // 1000 - max([int(self.st.get('xs_last') or 0)] + [int(x['args'][5]) for x in lost.values() if strat_of(x) == 'xs']) < X1S_GAP:
                log.info('Sinyal %s %s %s dilewati: SELL terakhir belum lewat 2 jam', nm, side, sym)
                post_tasks.append(('shadow_only', sym, side, strat, 'lewat_jarak', {'sig_px': close, 'sl_px': sl}, None)); continue
            if strat == 'xs':
                if btc_cf is None: btc_cf = confirm_snapshot(sym, side, at_ms, include_shadow=False)      # BTC data, the same for every coin: read once, so a failed read cannot hand the place of the strongest to a weaker one
                cf = dict(btc_cf)
                cf['side'] = side; cf['sig_px'] = close; cf['sl_px'] = sl
                cw = confirm_weight(side, cf) if self.cfg.get('confirm_live', True) else 1.0
                cf['w'] = cw
                if meta.get('f_set') is not None and meta.get('f_cur') is not None:
                    cf['text'] += f" · Fund {meta['f_set']*100:+.3f}%/{meta['f_cur']*100:+.3f}%✓"
                cf['big'] = meta.get('big')
                if cf['big'] is not None: cf['text'] += f" · Trader besar L/S {cf['big']:.2f}✓"
                log.info('%s %s %s %s -> %s', nm, side, sym, cf['text'], 'DILEWATI (top trader BTC < 1,15)' if cw == 0 else 'lolos')
                if cw == 0:
                    post_tasks.append(('shadow_only', sym, side, strat, 'lewat_konfirmasi', cf, None)); continue
            else:
                vs1 = float(meta.get('vs1') or 0); tbr1 = float(meta.get('tbr1') or 0); br1 = float(meta.get('br1') or 0)
                f_set = meta.get('f_set'); f_cur = meta.get('f_cur')
                f_txt = f" Fund {f_set*100:+.3f}%/{f_cur*100:+.3f}%✓" if (f_set is not None and f_cur is not None) else ''
                b_txt = f" Body {br1*100:.0f}%" if br1 > 0 else ''
                d20, ls = meta.get('d20'), meta.get('ls')
                p_txt = f" L/S akun {ls:.2f}" if ls is not None else f" Puncak 20h {d20*100:+.1f}%" if d20 is not None else ''
                cf = {'side': side, 'w': 1.0, 'score': 1, 'max': 1, 'sig_px': close, 'sl_px': sl, 'ls': ls, 'd20': d20, 'text': f"Konf: Vol {vs1:.1f}× TBR {tbr1*100:.0f}%{b_txt}{p_txt}{f_txt}"}
                cw = 1.0
                log.info('%s %s %s %s -> lolos', nm, side, sym, cf['text'])
            if not self.cfg['dry_run'] and len(n_side[strat]) >= cap[strat]:
                post_tasks.append(('shadow_only', sym, side, strat, 'lewat_maks', cf, None))
                log.info('Sinyal %s %s %s dilewati: sudah %d posisi %s', nm, side, sym, len(n_side[strat]), side); continue
            w = float(self.cfg.get(f'{strat}_risk_mult') or 0) * cw
            if not w > 0:
                post_tasks.append(('shadow_only', sym, side, strat, 'mati', cf, None)); continue
            if not self.cfg['dry_run'] and strat in GP and gross_max > 0 and gross + 1 > gross_max + 1e-9:
                post_tasks.append(('shadow_only', sym, side, strat, 'lewat_maks', cf, None))
                log.info('Sinyal %s %s %s dilewati: sudah %d posisi terbuka (maks %.0f)', nm, side, sym, gross, gross_max); continue
            why = f'2 jam terakhir jebol low 24 jam {level}' if strat == 'xs' else f"SQZ-A break {SQZ_HI_WIN}j {level} · vol {meta.get('vs1', 0):.1f}× · TBR {meta.get('tbr1', 0)*100:.0f}%"
            log.info('Sinyal %s %s %s: harga %s, %s', nm, side, sym, close, why)
            ok = False; open_rep = None
            for _ in range(4):    # P12S/SQZ-A go first: when resting OB limits hold the margin, free it and try again
                try:
                    res = self.open_pos(sym, side, sl, close, strat, w, rr=meta.get('rr', RR), confirm=cf, sig_t=int(at_ms // 1000), wallet=cached_wallet, defer_report=True)
                    if isinstance(res, tuple):
                        ok, open_rep = res
                    else:
                        ok = bool(res)
                    break
                except Exception as e:
                    if is_margin_err(e) and self.ob_free_margin(nm): continue
                    log.error('%s: order gagal: %s', sym, e); break
            else: log.error('%s: order gagal: margin tetap kurang setelah limit OB dibatalkan', sym)
            status = 'buka' if ok else ('dry_run' if self.cfg['dry_run'] else 'gagal')
            post_tasks.append(('full', sym, side, strat, status, cf, open_rep))
            busy.add(sym)
            if ok:
                n_side[strat].add(sym)
                if strat in GP: gross += 1
            if ok and not self.st['positions'].get(sym, {}).get('sl_id', 1):      # opened, but SL and close both failed: rescue it first, before new orders and reports
                log.error('%s: tanpa SL, sinyal lain di putaran ini dilewati', sym)
                self.guard_at = time.time(); self.check_unprotected_positions(); break
            if sym in lost:                                        # maybe open at Binance, without SL: find_lost looks it up first, no other orders until then
                log.error('%s: jawaban order tidak sampai, sinyal lain di putaran ini dilewati', sym); break
        # Phase 2 (E3): send website reports + shadow enrichment AFTER all market orders & SL/TP are placed!
        for kind, sym, side, strat, status, cf, open_rep in post_tasks:
            if open_rep:
                try: report(self.cfg, open_rep)
                except Exception as e: log.warning('%s: laporan open gagal: %s', sym, e)
            try:
                if kind == 'full' or (strat == 'xs' and status == 'lewat_konfirmasi'):
                    confirm_shadow_enrich(sym, at_ms, cf)
            except Exception as e: log.warning('%s: shadow enrich gagal: %s', sym, e)
            shadow_write(at_ms, sym, side, strat, status, cf)

    def prep_symbol_margin_lev(self, sym, sl_frac, notional=0.0):
        if self.cfg.get('margin_isolated', True):
            try: self.api.post('/fapi/v1/marginType', {'symbol': sym, 'marginType': 'ISOLATED'})
            except RuntimeError as e:
                if '-4046' not in str(e): log.warning('%s: margin isolated: %s', sym, e)
        if self.cfg.get('leverage_auto', True):
            # E2 (v2026.12.19.1): enforce MMR buffer so liquidation sits safely beyond the stop (fallback MMR=2.0%)
            mmr, tier_max = self.tier_mmr_and_maxlev(sym, notional)
            lev = int(max(1, min(20, tier_max, 1.0 / (2.0 * max(sl_frac, 1e-4) + mmr + 0.005))))
            tries = [lev] + [x for x in (10, 5, 3, 2, 1) if x < lev]
        else: tries = [int(self.cfg['leverage'])]
        for lv in tries:
            try: self.api.post('/fapi/v1/leverage', {'symbol': sym, 'leverage': lv}); return True
            except RuntimeError as e: log.warning('%s: leverage %dx: %s', sym, lv, e)
        log.error('%s: semua percobaan atur leverage gagal, entry dibatalkan demi keamanan', sym)
        return False

    def manage_pending(self):
        """Cancel any leftover pending limit orders from older versions cleanly."""
        pend = self.st.setdefault('pending_limits', {})
        if self.cfg['dry_run'] or not pend: return
        for sym, p in list(pend.items()):
            try: self.api.delete('/fapi/v1/order', {'symbol': sym, 'orderId': p['order_id']})
            except RuntimeError: pass
            del pend[sym]
        save_state(self.st)

    def open_pos(self, sym, side, sl, close, strat, w=1.0, rr=RR, confirm=None, sig_t=None, wallet=None, defer_report=False):
        """market order, then SL and TP (RR = rr) as Binance algo orders (closePosition).
        v2026.12.19.1: deterministic clientOrderId recovery (E4), MMR leverage buffer (E2), live slippage logging (P2), protect-or-flatten."""
        f = self.filters[sym]; s = 1 if side == 'BUY' else -1
        if not s * (close - sl) > 0: log.warning('%s: SL %.8f di sisi yang salah dari harga %.8f, dilewati', sym, sl, close); return False
        if self.cfg['risk_mode'] == 'usdt':
            risk = float(self.cfg['risk_usdt']) * w
        elif wallet is not None and wallet > 0:
            risk = float(wallet) * float(self.cfg['risk_percent']) / 100 * w
        else:
            risk = self.risk_usdt() * w
        qty = step_floor(risk / (s * (close - sl)), f['step'])
        qty = min(qty, f['maxQty'])
        if qty < f['minQty'] or qty * close < f['minNotional']:
            log.info('%s: jumlah %.8f di bawah minimum Binance untuk risiko %.2f USDT, dilewati', sym, qty, risk); return False
        if self.cfg['dry_run']:
            log.info('[DRY RUN] %s %s qty %s ~%s SL %s TP %s (RR %s)', side, sym, fmt(qty, f['step']), close, fmt(sl, f['tick']), fmt(close + s * rr * s * (close - sl), f['tick']), rr); return False
        if not self.prep_symbol_margin_lev(sym, s * (close - sl) / close, notional=qty * close):
            return False
        sig_ts = int(sig_t or time.time())
        cid = f"snr-{strat}-{sym[:12]}-{sig_ts}"
        o = None
        try:
            o = self.api.post('/fapi/v1/order', {'symbol': sym, 'side': side, 'type': 'MARKET', 'quantity': fmt(qty, f['step']), 'newClientOrderId': cid, 'newOrderRespType': 'RESULT'})
        except Exception as e:
            # E4: Look up exact deterministic origClientOrderId first, then positionRisk fallback!
            try:
                q = self.api.get('/fapi/v1/order', {'symbol': sym, 'origClientOrderId': cid}, signed=True)
                exq = float(q.get('executedQty') or 0)
                if exq > 0:
                    log.warning('%s: order POST error (%s) tapi origClientOrderId=%s SUDAH terisi (qty=%.6f) — lanjut pasang SL/TP!', sym, e, cid, exq)
                    o = q
                else:
                    raise e
            except Exception:
                try:
                    pr = self.api.get('/fapi/v2/positionRisk', {'symbol': sym}, signed=True)
                    row = next((r for r in (pr if isinstance(pr, list) else []) if r.get('symbol') == sym), None)
                    amt = float(row.get('positionAmt', 0)) if row else 0.0
                    if (amt > 0 and side == 'BUY') or (amt < 0 and side == 'SELL'):
                        log.warning('%s: order POST error (%s) tapi posisi SUDAH terbuka di Binance (qty=%.6f) — lanjut pasang SL/TP!', sym, e, abs(amt))
                        o = {'orderId': f'rec-{int(time.time())}', 'avgPrice': row.get('entryPrice', 0), 'executedQty': abs(amt)}
                    else:
                        raise e
                except Exception:
                    if order_unsure(e):
                        self.st.setdefault('lost', {})[sym] = {'cid': cid, 'strat': strat, 'side': side, 't': int(time.time()), 'args': [sl, close, w, rr, confirm, sig_ts, risk, qty]}
                        try: save_state(self.st)
                        except (OSError, RuntimeError) as e2: log.warning('%s: file status belum bisa ditulis (%s)', sym, e2)
                    raise e
        return self.book_pos(sym, side, strat, o, sl, close, w, rr, confirm, sig_ts, risk, qty, defer_report)

    def find_lost(self):
        """Market orders whose answer got lost (connection, Binance 'status unknown'): filled after all -> SL/TP now and into the book,
        unknown to Binance -> forgotten, Binance cannot be asked -> again on the next round."""
        for sym, x in list((self.st.get('lost') or {}).items()):
            try: o = self.api.get('/fapi/v1/order', {'symbol': sym, 'origClientOrderId': x['cid']}, signed=True)
            except RuntimeError as e:
                if '-2013' not in str(e): log.warning('%s: nasib order belum terbaca (%s), dicek lagi', sym, e); continue
                o = {}
            filled = float(o.get('executedQty') or 0) > 0
            if not filled and time.time() - x['t'] < 30: continue      # Binance refuses an order older than its recvWindow (10 s): after 30 s 'does not exist' is final
            del self.st['lost'][sym]
            log.warning('%s: order yang jawabannya hilang %s', sym, 'TERNYATA terisi, SL/TP dipasang sekarang' if filled else 'tidak jadi di Binance')
            if filled: self.book_pos(sym, x['side'], x['strat'], o, *x['args'])
            save_state(self.st)

    def book_pos(self, sym, side, strat, o, sl, close, w, rr, confirm, sig_ts, risk, qty, defer_report=False):
        """A filled market order `o`: SL and TP at Binance, then into the state and the journal. False = the position was closed again."""
        f = self.filters[sym]
        s = 1 if side == 'BUY' else -1; ex = 'SELL' if side == 'BUY' else 'BUY'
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
        past = not s * (entry - sl) > 0                         # filled beyond the stop: out again at once
        if past:
            log.warning('%s: harga isi %.8f sudah melewati SL %.8f, posisi ditutup lagi', sym, entry, sl)
            if self.close_now(sym, filled, side): return False
        # risk was sized on the signal close; if the real fill is further from the SL, buy back the excess so the loss at SL stays ≈ the planned risk
        want = filled if past else step_floor(risk / (s * (entry - sl)), f['step']); trim_id = None; trimmed = False
        if filled - want >= f['minQty'] and filled * s * (entry - sl) > 1.05 * risk:
            try:
                trim_id = self.api.post('/fapi/v1/order', {'symbol': sym, 'side': ex, 'type': 'MARKET', 'quantity': fmt(filled - want, f['step']), 'reduceOnly': 'true'}).get('orderId')
                log.info('%s: harga isi %.8f (sinyal %.8f), jumlah dikurangi %s -> %s supaya rugi di SL tetap ±%.2f USDT', sym, entry, close, fmt(filled, f['step']), fmt(want, f['step']), risk)
                filled = want; trimmed = True
            except RuntimeError as e: log.warning('%s: gagal mengurangi jumlah: %s', sym, e)
        ref = close if past else entry; tp = ref + s * rr * s * (ref - sl)
        if s < 0: sl_r = math.ceil(sl / f['tick'] - 1e-9) * f['tick']; tp_r = math.floor(tp / f['tick'] + 1e-9) * f['tick']
        else: sl_r = math.floor(sl / f['tick'] + 1e-9) * f['tick']; tp_r = math.ceil(tp / f['tick'] - 1e-9) * f['tick']
        a = b = {}
        try:
            if past: raise RuntimeError('harga sudah melewati SL dan posisi belum bisa ditutup')
            a = self.api.post('/fapi/v1/algoOrder', {'algoType': 'CONDITIONAL', 'symbol': sym, 'side': ex, 'type': 'STOP_MARKET', 'triggerPrice': fmt(sl_r, f['tick']),
                                                     'closePosition': 'true', 'workingType': 'CONTRACT_PRICE'})
            b = self.api.post('/fapi/v1/algoOrder', {'algoType': 'CONDITIONAL', 'symbol': sym, 'side': ex, 'type': 'TAKE_PROFIT_MARKET', 'triggerPrice': fmt(tp_r, f['tick']),
                                                     'closePosition': 'true', 'workingType': 'CONTRACT_PRICE'})
        except Exception as e:
            log.error('%s: SL/TP gagal dipasang (%s), posisi ditutup dulu sebelum bersihkan algo order', sym, e)
            closed_ok = self.close_now(sym, filled, side)
            if closed_ok:
                try: self.api.delete('/fapi/v1/algoOpenOrders', {'symbol': sym})
                except RuntimeError: pass
            notify(self.cfg, f"⚠️ {coin(sym)}: SL/TP gagal dipasang\n{e}\n{'Posisi langsung ditutup demi keamanan.' if closed_ok else 'GAGAL tutup posisi — CEK BINANCE SEKARANG! Bot terus mencoba memasang SL.'}", 'error')
            if closed_ok: return False
            self.guard_at = 0                                   # still open without SL: keep it in the state, open_signals starts the rescue right away
        t = int(o.get('updateTime') or 0) // 1000 or int(time.time() + self.api.offset / 1000)      # time of the fill on the Binance clock: the website counts its pauses from it
        fill_delay_s = max(0, t - sig_ts)
        entry_slip_bps = s * (entry - close) / close * 10000.0
        scale = abs(entry - sl) / max(abs(close - sl), 1e-12)
        if isinstance(confirm, dict):
            confirm['sig_px'] = close; confirm['sl_px'] = sl_r; confirm['tp_px'] = tp_r
            confirm['entry_slip_bps'] = round(entry_slip_bps, 2); confirm['fill_delay_s'] = fill_delay_s
        ticket = f"{sym}-{o['orderId']}"
        exp = (t + 3600 * EXPIRE_HOURS[strat]) if strat in EXPIRE_HOURS else None
        self.st['positions'][sym] = {
            'ticket': ticket, 'side': side, 'strat': strat,
            'entry': entry, 'sig_px': close, 'sig_t': sig_ts, 'fill_t': t, 'fill_delay_s': fill_delay_s,
            'entry_slip_bps': round(entry_slip_bps, 2), 'scale': round(scale, 4), 'trimmed': trimmed, 'risk_usdt': round(risk, 4),
            'sl': sl_r, 'sl0': sl_r, 'tp': tp_r, 'qty': filled, 'opened': t,
            'trim_id': trim_id, 'sl_id': a.get('algoId'), 'tp_id': b.get('algoId'), 'w': w, 'expire': exp,
            'confirm': {k: v for k, v in (confirm or {}).items() if k != 'text'} or None,
        }
        if strat == 'xs': self.st['xs_last'] = max(sig_ts, int(self.st.get('xs_last') or 0))      # the next SELL entry waits X1S_GAP from here
        try: save_state(self.st)
        except (OSError, RuntimeError) as e: log.error('%s: posisi terbuka, tapi file status belum bisa ditulis (%s), dicoba lagi di putaran berikutnya', sym, e)
        log.info('%s %s %s qty %s @ %s (sig %s, slip %+.1fbps, +%ds) | SL %s | TP %s (tanpa auto-close)',
                 STRAT_NAME[strat], side, sym, filled, entry, close, entry_slip_bps, fill_delay_s, fmt(sl_r, f['tick']), fmt(tp_r, f['tick']))
        open_rep = {'event': 'open', 'strategy': strat, 'ver': BOT_VERSION, 'ticket': ticket, 'symbol': sym, 'side': side,
                    'price': entry, 'sig_px': close, 'entry_slip_bps': round(entry_slip_bps, 2), 'fill_delay_s': fill_delay_s,
                    'risk_usdt': round(risk, 4), 'scale': round(scale, 4), 'sl': sl_r, 'tp': tp_r, 'lot': filled, 'time': t,
                    **({'confirm': confirm['text']} if confirm and confirm.get('text') else {})}
        if defer_report:
            return True, open_rep
        report(self.cfg, open_rep)
        return True

    def close_now(self, sym, qty, side='SELL'):
        try:
            self.api.post('/fapi/v1/order', {'symbol': sym, 'side': 'SELL' if side == 'BUY' else 'BUY', 'type': 'MARKET', 'quantity': fmt(qty, self.filters[sym]['step']), 'reduceOnly': 'true'})
            return True
        except RuntimeError as e:
            log.error('%s: GAGAL menutup posisi, tutup manual di Binance! (%s)', sym, e)
            self.alarm('tutup' + sym, f'🚨 {coin(sym)}: GAGAL menutup posisi\n{e}\nTutup manual di app Binance sekarang.')
            return False

    def check_unprotected_positions(self):
        """Check both STOP_MARKET and TAKE_PROFIT_MARKET on open Binance positions.
        Re-place missing SL/TP for bot-owned positions (or close reduce-only if already crossed); alert-only for manual positions.
        A position that is still without SL afterwards is tried again on the next round (30 seconds), not after 5 minutes."""
        if self.cfg['dry_run'] or not self.cfg['api_key']: return
        try:
            live = self.positions()
            if not live: return
            algos = self.api.get('/fapi/v1/openAlgoOrders', signed=True)
            alist = algos if isinstance(algos, list) else []
            has_sl = {a.get('symbol') for a in alist if a.get('orderType') == 'STOP_MARKET' or a.get('type') == 'STOP_MARKET'}
            has_tp = {a.get('symbol') for a in alist if a.get('orderType') == 'TAKE_PROFIT_MARKET' or a.get('type') == 'TAKE_PROFIT_MARKET'}
            own = self.st.get('positions') or {}
            naked_manual = []; placed = []
            for sym, amt in live.items():
                p = own.get(sym)
                if not p:
                    if sym not in has_sl: naked_manual.append(sym)
                    continue
                side = p.get('side', 'SELL'); ex = 'SELL' if side == 'BUY' else 'BUY'; s = 1 if side == 'BUY' else -1
                f = self.filters.get(sym)
                if not f: continue
                missing_sl = sym not in has_sl and p.get('sl')
                missing_tp = sym not in has_tp and p.get('tp')
                if not (missing_sl or missing_tp): continue
                try:
                    last_px = float(self.api.get('/fapi/v1/ticker/price', {'symbol': sym}).get('price') or 0)
                except Exception:
                    last_px = 0.0
                if missing_sl:
                    sl_px = float(p['sl']); crossed = last_px > 0 and s * (last_px - sl_px) <= 0; err = None
                    if not crossed:
                        try:
                            a = self.api.post('/fapi/v1/algoOrder', {'algoType': 'CONDITIONAL', 'symbol': sym, 'side': ex, 'type': 'STOP_MARKET',
                                                                     'triggerPrice': fmt(sl_px, f['tick']), 'closePosition': 'true', 'workingType': 'CONTRACT_PRICE'})
                            p['sl_id'] = a.get('algoId'); placed.append(sym)
                            log.warning('%s: SL hilang terdeteksi dan dipasang ulang @ %s', sym, fmt(sl_px, f['tick']))
                            notify(self.cfg, f'🛠 {coin(sym)}: SL hilang dipasang ulang @ {fmt(sl_px, f["tick"])}', 'error')
                        except Exception as e: err = e; crossed = '-2021' in str(e)          # "would immediately trigger": the price is already past the SL
                    if crossed:
                        log.error('%s: SL hilang & harga sudah melewati SL %.8f — tutup posisi!', sym, sl_px)
                        if self.close_now(sym, abs(amt), side): notify(self.cfg, f'🚨 {coin(sym)}: SL hilang & sudah lewat batas — posisi ditutup market!', 'error')
                        else: self.guard_at = 0
                        continue
                    if err:
                        self.guard_at = 0; log.error('%s: gagal pasang ulang SL: %s', sym, err)
                        self.alarm('sl' + sym, f'🚨 {coin(sym)}: SL hilang & gagal dipasang ulang\n{err}\nDicoba lagi tiap 30 detik.')
                if missing_tp:
                    tp_px = float(p['tp'])
                    if last_px > 0 and s * (tp_px - last_px) <= 0:
                        log.warning('%s: TP hilang & harga %.8f sudah melewati TP %.8f — tutup posisi!', sym, last_px, tp_px)
                        if self.close_now(sym, abs(amt), side): notify(self.cfg, f'✅ {coin(sym)}: TP hilang & target tercapai — posisi ditutup market!', 'info')
                        else: self.guard_at = 0
                        continue
                    try:
                        b = self.api.post('/fapi/v1/algoOrder', {'algoType': 'CONDITIONAL', 'symbol': sym, 'side': ex, 'type': 'TAKE_PROFIT_MARKET',
                                                                 'triggerPrice': fmt(tp_px, f['tick']), 'closePosition': 'true', 'workingType': 'CONTRACT_PRICE'})
                        p['tp_id'] = b.get('algoId'); placed.append(sym)
                        log.warning('%s: TP hilang terdeteksi dan dipasang ulang @ %s', sym, fmt(tp_px, f['tick']))
                    except Exception as e:
                        log.warning('%s: gagal pasang ulang TP: %s', sym, e)
            if placed: save_state(self.st)
            if naked_manual:
                msg = f"🚨 Posisi manual TANPA SL di Binance: {', '.join(coin(s) for s in naked_manual)}\nSegera cek & pasang SL manual di app Binance!"
                log.error(msg)
                notify(self.cfg, msg, 'error')
        except Exception as e:
            self.guard_at = 0; log.warning('Cek SL/TP posisi terbuka gagal: %s', e)

    def move_sl_to_be(self, sym, p, live_qty):
        """After X1B TP1 (70%) fills, move SL on remaining 30% runner to Breakeven (+0.15% fee cover)."""
        f = self.filters[sym]
        part = p['partial']
        be_px = float(part['be_px'])
        tp2_px = float(p['tp'])
        cancelled_all = False
        try:
            if p.get('sl_id'):
                self.api.delete('/fapi/v1/algoOrder', {'algoId': p['sl_id']})
            else:
                self.api.delete('/fapi/v1/algoOpenOrders', {'symbol': sym}); cancelled_all = True
        except RuntimeError:
            try: self.api.delete('/fapi/v1/algoOpenOrders', {'symbol': sym}); cancelled_all = True
            except RuntimeError as e: log.warning('%s: batal SL lama gagal (%s)', sym, e)
        try:
            a = self.api.post('/fapi/v1/algoOrder', {'algoType': 'CONDITIONAL', 'symbol': sym, 'side': 'SELL', 'type': 'STOP_MARKET',
                                                     'triggerPrice': fmt(be_px, f['tick']), 'closePosition': 'true', 'workingType': 'CONTRACT_PRICE'})
            if cancelled_all:
                b = self.api.post('/fapi/v1/algoOrder', {'algoType': 'CONDITIONAL', 'symbol': sym, 'side': 'SELL', 'type': 'TAKE_PROFIT_MARKET',
                                                         'triggerPrice': fmt(tp2_px, f['tick']), 'closePosition': 'true', 'workingType': 'CONTRACT_PRICE'})
                p['tp_id'] = b.get('algoId')
        except RuntimeError as e:
            log.warning('%s: geser SL ke BE %s ditolak (%s), sisa posisi ditutup di harga pasar', sym, fmt(be_px, f['tick']), e)
            self.close_now(sym, live_qty, 'BUY')
            part['be_done'] = True; save_state(self.st)
            return
        part['be_done'] = True; p['sl'] = be_px; p['sl_id'] = a.get('algoId'); save_state(self.st)
        log.info('X1B %s: TP1 (70%%) terisi! SL sisa 30%% digeser ke BE %s (TP2 tetap %s)', sym, fmt(be_px, f['tick']), fmt(tp2_px, f['tick']))
        notify(self.cfg, f'✅ {coin(sym)} TP1 (70%) terisi\nSL sisa 30% digeser ke BE {fmt(be_px, f["tick"])} · TP2 {fmt(tp2_px, f["tick"])}')

    # ----- every loop: partial BE moves, legacy time-stops, and positions that closed at TP/SL -----
    def manage(self):
        self.manage_pending(); self.find_lost()
        if self.cfg['dry_run'] or not self.st['positions']: return
        try: live = self.positions()
        except RuntimeError as e:
            log.warning('Posisi tidak terbaca (%s): cek ulang nanti, tidak ada yang diubah.', e); return
        for sym, p in list(self.st['positions'].items()):
            side = p.get('side', 'SELL'); ex = 'SELL' if side == 'BUY' else 'BUY'
            if (live.get(sym, 0) > 0) if side == 'BUY' else (live.get(sym, 0) < 0):                                # still open
                p.pop('miss', None)
                part = p.get('partial')
                if part and not part.get('be_done') and abs(live[sym]) <= float(p['qty']) * 0.50:
                    self.move_sl_to_be(sym, p, abs(live[sym]))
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
            try: self.api.delete('/fapi/v1/algoOpenOrders', {'symbol': sym})   # closed for sure: cancel leftover TP/SL algos
            except RuntimeError: pass
            try: self.api.delete('/fapi/v1/allOpenOrders', {'symbol': sym})    # also cancel leftover TP1 limit if full SL hit first
            except RuntimeError: pass
            pnl, funding_pnl, exit_px, reason = 0.0, 0.0, None, 'manual'
            try:
                pnl = sum(float(x['realizedPnl']) - float(x['commission']) for x in trades if x['commissionAsset'] == 'USDT')
                if closes:
                    q = sum(float(x['qty']) for x in closes); exit_px = sum(float(x['price']) * float(x['qty']) for x in closes) / q
                inc = self.api.get('/fapi/v1/income', {'symbol': sym, 'incomeType': 'FUNDING_FEE', 'startTime': p['opened'] * 1000}, signed=True)
                funding_pnl = sum(float(x['income']) for x in inc)
                pnl += funding_pnl
            except RuntimeError as e:
                log.warning('%s: hasil trade tidak terbaca: %s', sym, e)
            if p.get('trail') or (p.get('partial') and p['partial'].get('be_done')):
                reason = 'tp' if pnl > 0 else 'sl'
            elif exit_px is not None:
                r1 = abs(p.get('sl0', p['sl']) - p['entry'])               # 1R in price
                reason = 'tp' if abs(exit_px - p['tp']) <= 0.25 * r1 else 'sl' if abs(exit_px - p['sl']) <= 0.25 * r1 else 'manual'
            if reason == 'manual' and p.get('time_close_at'): reason = 'time'
            s_dir = 1 if side == 'BUY' else -1
            exit_slip_bps = None
            if exit_px is not None and reason in ('tp', 'sl'):
                trig = float(p['tp']) if reason == 'tp' else float(p.get('sl0', p['sl']))
                if trig > 0:
                    exit_slip_bps = round(s_dir * (trig - exit_px) / trig * 10000.0, 2)
            risk_u = float(p.get('risk_usdt') or 0)
            r_realized = round(pnl / risk_u, 4) if risk_u > 0 else None
            log.info('Posisi %s ditutup (%s) | hasil %.2f USDT | R=%s | exit_slip=%s bps',
                     sym, reason.upper(), pnl, f'{r_realized:+.2f}' if r_realized is not None else 'n/a',
                     f'{exit_slip_bps:+.1f}' if exit_slip_bps is not None else 'n/a')
            self.bal_pushed = 0                                   # send the new balance on the next loop
            report(self.cfg, {'event': 'close', 'strategy': strat_of(p), 'ver': BOT_VERSION, 'ticket': p['ticket'], 'symbol': sym, 'side': side, 'price': exit_px or p['entry'], 'profit': round(pnl, 2),
                              'funding_pnl': round(funding_pnl, 4), 'r_realized': r_realized, 'exit_slip_bps': exit_slip_bps,
                              'entry_slip_bps': p.get('entry_slip_bps'), 'fill_delay_s': p.get('fill_delay_s'), 'sig_px': p.get('sig_px'),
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

    REMOTE = {'risk_mode': ('mode',), 'risk_percent': ('num', 0.1, 5, 2), 'risk_usdt': ('num', 0.5, 500, 2),
              'xs_enabled': ('bool',), 'max_xs_positions': ('num', 0, MAX_SIDE, 0),
              'xb_enabled': ('bool',), 'max_xb_positions': ('num', 0, MAX_SIDE, 0),
              'ob_enabled': ('bool',), 'max_ob_positions': ('num', 0, 12, 0), 'max_ob_side': ('num', 1, 12, 0),
              'gross_r_max': ('num', 1, 2 * MAX_SIDE, 0),
              'stop_balance_usdt': ('num', 0, 100000, 0), 'max_loss_streak': ('num', 0, 40, 0),
              'leverage_auto': ('bool',), 'leverage': ('num', 1, 20, 0), 'margin_isolated': ('bool',), 'daily_summary': ('bool',),
              'summary_hours_kst': ('hours',), 'exclude': ('syms',)}
    LABEL = {'risk_mode': 'Cara risiko', 'risk_percent': 'Risiko', 'risk_usdt': 'Risiko USD',
             'xs_enabled': 'P12S', 'max_xs_positions': 'Maks P12S',
             'xb_enabled': 'SQZ-A', 'max_xb_positions': 'Maks SQZ-A',
             'ob_enabled': 'OB', 'max_ob_positions': 'Maks OB', 'max_ob_side': 'Maks OB searah',
             'gross_r_max': 'Maks bersamaan P12S+SQZ-A', 'confirm_live': 'Konfirmasi', 'auto_update': 'Update otomatis',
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
        c = fetch_control(self.cfg, self.applied()); first = not getattr(self, 'ctl_ok', False)
        if c is not None: self.ctl_ok = True
        elif first and self.cfg['report_url'] and self.cfg['report_key']:     # not read since the start: the last known settings; none known = no new positions until the website answers
            c = self.st.get('ctl') or {'paused': True}
            log.warning('Website belum terbaca sejak bot mulai: memakai setelan terakhir%s', ' (dijeda dulu)' if c.get('paused') else '')
        else: return
        remote = c.get('set') if isinstance(c.get('set'), dict) else {}
        changes, reload = [], False
        for k, spec in self.REMOTE.items():
            v = self.remote_val(spec, remote.get(k))
            want = self.base[k] if v is None else v
            if want != self.cfg.get(k):
                self.cfg[k] = want
                changes.append(f'{self.LABEL[k]}: {self.show(k, want)}')
                if k in ('exclude', 'xs_enabled', 'xb_enabled'): reload = True
        paused = c.get('paused') is True
        if paused != self.paused:
            self.paused = paused
            changes.append('⏸ Jeda: tidak buka posisi baru (posisi terbuka tetap jalan)' if paused else '▶️ Lanjut: boleh buka posisi baru lagi')
        keep = {'set': remote, 'paused': paused}
        if getattr(self, 'ctl_ok', False) and keep != self.st.get('ctl'):
            self.st['ctl'] = keep
            try: save_state(self.st)
            except (OSError, RuntimeError) as e: log.warning('Setelan website belum tersimpan di file status: %s', e)
        reset_at = c.get('resetAt') if isinstance(c.get('resetAt'), (int, float)) else 0
        if reset_at and reset_at > self.st.get('reset_at', 0):          # the website's "Nol-kan" button (only a recent press counts)
            self.st['reset_at'] = reset_at
            if reset_at > (time.time() - 900) * 1000 and (self.st.get('loss_streak', 0) or self.st.get('eq_brake_sent', 0)):
                self.st['loss_streak'] = 0; self.st['brake_sent'] = 0; self.st['eq_brake_sent'] = 0; self.st['peak_balance'] = 0; changes.append('Rem kalah beruntun & drawdown di-nol-kan')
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
        """cancel pending limits and close every position THIS bot opened at market (reduce-only); manual positions are not touched"""
        self.ob_cancel_all('darurat dari website'); self.find_lost()       # an order whose answer got lost is closed here too
        pend = dict(self.st.get('pending_limits') or {})
        for sym, p in pend.items():
            try: self.api.delete('/fapi/v1/order', {'symbol': sym, 'orderId': p['order_id']})
            except RuntimeError: pass
            self.st['pending_limits'].pop(sym, None)
        if pend: save_state(self.st)
        own = dict(self.st.get('positions') or {})
        log.error('DARURAT dari website: tutup %d posisi bot (+ %d limit batal).', len(own), len(pend))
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
        lines = [f"🟢 Bot 1 SELL + 1 BUY (Direct · Pure 1:2) aktif · {'TESTNET' if self.cfg['testnet'] else 'akun asli'}" + (' · DRY RUN' if self.cfg['dry_run'] else ''),
                 f"P12S   {'SELL ≥$20jt · tiap 15 mnt: 2 jam merah kuat jebol low 24j + BTC < EMA50 + BTC 24j ≥ −5% + pasar tidak tidur (72j ≥4,5%) + rasio trader besar koin ≥2,5 + Dual Funding ≥0 · jarak antar SELL 2 jam · SL 1,2 ATR (1,5–4,3%) · 1:2 · maks ' + str(self.cfg['max_xs_positions']) if on('xs') else 'mati'}",
                 f"SQZ-A  {'BUY ≥$20jt · tiap 15 mnt: Break 6j + Vol ≥2× + TBR ≥53% + dekat puncak 20h / rasio akun ≤0,6 + pasar 72j < +7% & jarak koin < 8% + Dual Funding ≤0 · SL 2,0 ATR · 1:2 · maks ' + str(self.cfg['max_xb_positions']) if on('xb') else 'mati'}",
                 f"Exit   100% Market langsung (NO retest · NO partial · NO BE · ZERO auto-close)",
                 f"Risiko {self.risk_text()} per trade · maks {int(float(self.cfg.get('gross_r_max') or 0))} posisi P12S+SQZ-A bersamaan",
                 f"Rem    {str(mx) + ' SL beruntun' if mx > 0 else 'beruntun mati'} · saldo {'$' + usd(stop) if stop > 0 else 'mati'}"]
        legacy = [k for k, v in self.st['positions'].items() if strat_of(v) not in PARTS]
        if legacy: lines.append(f"Posisi lama  {', '.join(coin(x) for x in legacy)} (selesai sendiri di SL/TP)")
        if self.paused: lines.append('⏸ Dijeda dari website')
        lines.append(f'Versi {BOT_VERSION}')
        return '\n'.join(lines)

    def run(self):
        global LIMIT_API
        LIMIT_API = self.api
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
        self.load_brackets()
        self.push_balance()
        self.guard_at = last_sync = time.time()
        self.check_unprotected_positions()
        while True:
            if time.time() - self.ctl_at > 60: self.control()
            if time.time() - getattr(self, 'bal_pushed', 0) > (60 if self.st['positions'] else 900): self.push_balance()   # every minute while positions are open, else every 15 min
            if os.path.exists(STOP_FILE):
                log.info('stop.flag ditemukan, bot berhenti.')
                notify(self.cfg, '⏹ Bot berhenti (perintah --stop)\nPosisi terbuka tetap aman dengan SL/TP di Binance.'); return
            if os.path.exists(RESET_FILE):
                try: os.remove(RESET_FILE)
                except OSError: pass
                self.st['loss_streak'] = 0; self.st['brake_sent'] = 0; self.st['eq_brake_sent'] = 0; self.st['peak_balance'] = 0; save_state(self.st)
                log.info('Rem kalah beruntun & drawdown di-reset.'); notify(self.cfg, '🔄 Rem kalah beruntun & drawdown di-nol-kan\nBot kembali membuka posisi baru.')
            if self.st.get('lost'):                                  # an order whose answer got lost is looked up before new ones go out
                try: self.find_lost()
                except Exception as e: log.warning('Cek order yang jawabannya hilang gagal: %s', e)
            if self.st['positions'] and not self.guard_at: self.guard_at = time.time(); self.check_unprotected_positions()      # a position without SL goes before the scan
            now_s = int(time.time() + self.api.offset / 1000)
            sigs = []
            hb, qb, do_xs, jobs = self.due(now_s)
            if do_xs or jobs:
                save_state(self.st)
                if do_xs: log.info('H1 %s UTC tutup: cek %s', datetime.fromtimestamp(hb, timezone.utc).strftime('%Y-%m-%d %H:%M'), ' & '.join(j[0] for j in jobs) or 'dilewati, sudah terlalu lama')
                # E1 + E3: scan SELL and BUY in parallel so SELL settlement wait never delays BUY; E4: isolate exceptions
                with ThreadPoolExecutor(max_workers=2) as scan_ex:
                    for nm_sc, fut in [(n, scan_ex.submit(fn, now_s, t)) for n, fn, t in jobs]:
                        try:
                            res_sc = fut.result()
                            if res_sc: sigs += res_sc
                        except Exception as e:
                            log.exception('Scan %s gagal: %s', nm_sc, e)
                            notify(self.cfg, f'⚠️ Scan {nm_sc} gagal\n{e}', 'error')
                if jobs: save_state(self.st)
                late = int(time.time() + self.api.offset / 1000) - qb
                if sigs and late > LATE_SCAN + 120:                  # the scan itself took minutes (network, request limit)
                    log.warning('%d sinyal dilewati: data baru lengkap %d menit setelah candle tutup', len(sigs), late // 60); sigs = []
                if do_xs and not sigs: log.info('PAIR A: belum ada entry di candle ini.')
                if sigs:
                    try: self.open_signals(sigs, qb)
                    except Exception as e:
                        log.exception('open_signals gagal: %s', e)
                        notify(self.cfg, f'🚨 Eksekusi sinyal gagal: {e}', 'error')
                    sigs = []
                if do_xs:
                    try: self.scan_ob(now_s, hb); self.st.pop('ob_err', None)
                    except Exception as e:
                        log.exception('Scan OB gagal: %s', e); self.st['ob_err'] = f'scan: {type(e).__name__}: {e}'[:200]
                        try: self.ob_report(now_s)
                        except Exception: pass
            # Refresh daily liquid universe between two scans (minute :35..:50) so entries never stall
            if 2100 <= now_s - hb <= 3000 and (now_s // 86400) > self.liq.get('day', -1):
                try: self.liquid_coins(now_s, force=True)
                except Exception as e: log.warning('Refresh koin likuid gagal: %s', e)
            if self.st.get('ob_setups'):
                try: self.ob_poll(); self.ob_place(int(time.time() + self.api.offset / 1000))
                except Exception as e:
                    log.exception('Cek order OB gagal: %s', e); self.st['ob_err'] = f'cek: {type(e).__name__}: {e}'[:200]
            try: self.manage()
            except Exception as e: log.warning('Cek posisi gagal: %s', e)
            if self.st.get('positions') and time.time() - self.guard_at > 300:
                self.guard_at = time.time()
                self.check_unprotected_positions()
            try: self.summary()
            except Exception as e: log.warning('Ringkasan gagal: %s', e)
            if self.cfg.get('auto_update', True) and 600 <= now_s - hb <= 3000 and now_s // H1 != self.st.get('upd_h'):   # once per hour, away from the H1 close
                self.st['upd_h'] = now_s // H1
                mk = read_json(UPDATE_MARK, None)
                if mk and time.time() - mk.get('at', 0) > 7200:
                    try: os.remove(UPDATE_MARK)
                    except OSError: pass
                if try_update(self.cfg): save_state(self.st); return
            if time.time() - last_sync > 3600:
                try: self.api.sync_time(); self.load_symbols(); self.load_brackets(); self.check_unprotected_positions()
                except Exception as e: log.warning('%s', e)
                last_sync = time.time()
            resting = any(v.get('order_id') for v in self.st.get('ob_setups', {}).values())
            time.sleep(3 if resting else self.nap())              # 3 s while OB limits rest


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
    given = next((a.split('=', 1)[1] for a in args if a.startswith('strat=')), None)
    if given and given not in STRAT_NAME: sys.exit('strat harus ' + ', '.join(STRAT_NAME))
    part = lambda side: given or ('xb' if side == 'BUY' else 'xs')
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
        amt = float(r['positionAmt']); side = 'BUY' if amt > 0 else 'SELL'; strat = part(side)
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
             'qty': abs(amt), 'opened': int(fills[0]['time']) // 1000, 'sig_t': entry_candle({'opened': int(fills[0]['time']) // 1000}), 'trim_id': None,
             'sl_id': next((a.get('algoId') for a in mine if 'STOP' in typ(a) and 'PROFIT' not in typ(a)), None),
             'tp_id': next((a.get('algoId') for a in mine if 'TAKE_PROFIT' in typ(a)), None)}
        if strat in EXPIRE_HOURS: p.update(w=1.0, expire=p['opened'] + 3600 * EXPIRE_HOURS[strat])
        st['positions'][sym] = p
        if strat == 'xs': st['xs_last'] = max(p['sig_t'], int(st.get('xs_last') or 0))
        report(cfg, {'event': 'open', 'strategy': strat, 'ticket': p['ticket'], 'symbol': sym, 'side': side, 'price': p['entry'], 'sl': sl, 'tp': tp, 'lot': p['qty'], 'time': p['opened']})
        print(f'{sym}: diambil alih ({STRAT_NAME[strat]} {side}, entry {p["entry"]}, SL {sl}, TP {tp}); TP/SL-nya nanti dilaporkan.')
    save_state(st)
    # 2) missed close reports
    for sym in syms:
        if sym in live: print(f'{sym}: masih terbuka di Binance, tidak ada yang dilaporkan.'); continue
        tr = history(sym)
        if not tr: print(f'{sym}: tidak ada transaksi 14 hari terakhir.'); continue
        last = tr[-1]['orderId']; cl = [x for x in tr if x['orderId'] == last]
        ex = cl[0]['side']; side = 'BUY' if ex == 'SELL' else 'SELL'; strat = part(side)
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
        report(cfg, {'event': 'open', 'strategy': 'lain', 'ver': BOT_VERSION, 'ticket': tk, 'symbol': 'TESTUSDT', 'side': 'SELL', 'price': 1.2345, 'sl': 1.2716, 'tp': 1.1881, 'lot': 107.8, 'time': t - 7 * 3600})
        report(cfg, {'event': 'close', 'strategy': 'lain', 'ver': BOT_VERSION, 'ticket': tk, 'symbol': 'TESTUSDT', 'side': 'SELL', 'price': 1.1881, 'profit': 4.98, 'reason': 'tp', 'lot': 107.8, 'time': t})
        notify(cfg, '🧪 Pesan tes\nKalau ini sampai, laporan bot ke Telegram berfungsi.')
        print('3 pesan tes dikirim (posisi TEST dibuka, ditutup TP, dan info). Hapus trade TEST di jurnal website (Trade -> Crypto) bila sudah dilihat.')
    elif cmd == '--sync':
        sync_command(sys.argv[2:])
    elif cmd == '--selftest':
        print(BOT_VERSION)
    elif cmd == '--update':
        cfg = load_config(); setup_log()
        v = try_update(cfg)
        print(f'Terpasang {v}. Bot yang berjalan di latar belakang memakai versi ini setelah mulai ulang.' if v else f'Tidak ada versi baru yang sah (sekarang {BOT_VERSION}).')
    elif cmd == '--status':
        try:
            with open(LOG_FILE, encoding='utf-8') as f: lines = f.readlines()[-15:]
            print(''.join(lines))
        except FileNotFoundError: print('Belum ada log.')
        print('stop.flag ada -> bot dihentikan' if os.path.exists(STOP_FILE) else '')
    else:
        sys.exit('Perintah: --install, --status, --stop, --reset, --uninstall, --test, --sync, --update')


if __name__ == '__main__':
    if len(sys.argv) > 1: command(sys.argv[1]); sys.exit(0)
    try:                                          # only one bot at a time (a second copy would double the orders)
        _lock = socket.socket(); _lock.bind(('127.0.0.1', LOCK_PORT))
    except OSError:
        sys.exit('Bot sudah berjalan (mungkin di latar belakang). Cek: python snr_bot.py --status · hentikan: python snr_bot.py --stop')
    if os.path.exists(STOP_FILE): os.remove(STOP_FILE)
    setup_log()
    cfg = load_config()
    log.info('Bot P12S + SQZ-A (Pure 1:2 TP/SL) %s mulai', BOT_VERSION)
    try:
        Bot(cfg).run()
    except KeyboardInterrupt:
        log.info('Bot dihentikan. Posisi terbuka tetap punya SL/TP di Binance.')
        notify(cfg, '⏹ Bot dihentikan manual (Ctrl+C)\nPosisi terbuka tetap aman dengan SL/TP di Binance.')
    except Exception as e:
        log.exception('Bot error: %s', e)
        notify(cfg, f'💥 Bot error dan berhenti\n{e}\nMode autostart: jalan lagi otomatis dalam 30 detik.', 'error')
        rollback_if_fresh_update(cfg)
        raise
