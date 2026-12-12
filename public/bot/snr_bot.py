#!/usr/bin/env python3
"""
Bot Binance USDⓈ-M Futures — Pure 1:2 TP/SL, ZERO Auto-Close. Versi 2026.12.12.3 (L8 dihapus, OB ditambah 12 Des 2026):
  P12S SELL (jebol low 10 candle H4 + retest H1, SL 1,2 ATR maks 5%) + P12B BUY (BTC +1,8% → Top-8 RS24) + OB BUY/SELL
  (order block H1 semua koin likuid, limit di tengah OB). Backtest 2023 – Nov 2026: P12S + P12B ±39 trade/bln PF 1,63 · OB ±162 trade/bln PF 1,27.
P12S/P12B Market Order, OB Limit Order, NO Partial TP, NO Break-Even, ZERO Auto-Close (100% murni SL/TP di server Binance).
Posisi lama dari versi sebelumnya (IFVG / SQZ / BIGB / ALTS / dll.) tetap dipantau sampai tertutup sendiri di SL / TP.

P12S (SELL, journal key 'xs'), versi 2026.12.12.1 (lebih simpel), dicek tiap tutup H1 di semua altcoin USDT likuid (kecuali BTC):
  Sinyal   = candle H4 bergulir (4 fase dari H1) MERAH KUAT (body ≥ 1,2 × ATR14(H4), body/range ≥ 0,45) tutup di bawah LOW TERENDAH
             10 candle H4 sebelumnya, D1 close < EMA50(D1), BTC 24 jam ≥ −3% (anti-flush), L/S top trader BTC ≥ 1,15 (konfirmasi).
             (Tidak lagi: pivot 5-bar, aturan 'dipakai sekali', EMA100 < EMA400.)
  Entry    = H1 Pullback-Retest (RTx): tunggu 1 candle H1 hijau (maks 6 jam setelah sinyal H4), lalu Market SELL saat candle
             H1 berikutnya menutup di bawah low candle hijau itu (maks 8 jam setelah sinyal H4).
  Exit     = SL = entry + 1,2 × ATR14(H4) (jarak 0,4%..5,0%, koin terlalu liar dilewati) · TP = 2,0 × risiko (Pure 1:2).
  Backtest 2023 – Okt 2026: 155 koin 27,2 trade/bln PF 1,72 (2023-24 1,60 / 2025-26 1,81) DD 30R; 32 koin 5m PF 1,67.
  Parity: x1s_h4_signal = riset strat_repair_claude/simple_sell_retest.py (3.847 / 3.847 sinyal sama).

P12B (BUY, journal key 'xb'), dicek tiap tutup H1:
  Pemicu   = BTCUSDT D1 close > EMA50(D1), BTC H1 close > EMA200(H1), BTC naik ≥ 1,8% dalam 2 jam (cooldown 4 jam).
  Seleksi  = ranking seluruh altcoin USDT likuid berdasarkan Relative Strength 24 jam vs BTC (RS24), ambil Top-8 terkuat.
  Entry    = Market BUY langsung di tutup H1 (tanpa limit order, pasti terisi).
  Exit     = SL = entry − 2,0 × ATR14(H1) (jarak 0,4%..12%) · TP = 2,0 × risiko (Pure 1:2).
  Default  = maks 6 posisi (bisa diatur 0..6 di website).

Konfirmasi (confirm_live, 10 Des 2026, bisa dimatikan di website): SELL dilewati bila rasio L/S top trader BTC < 1,15; risiko tidak diubah.
  P12B (sejak 2026.12.10.6): pemicu BUY dilewati bila rasio L/S SEMUA akun BTC (ritel) di atas rata-rata 30 harinya
  (= z30d > 0, ritel sedang ramai long). Lab A 10 Des, diuji sebelum melihat hasil: M30-155 PF 1,32 -> 1,46, DD 39 -> 26R;
  5m-32 PF 1,46 -> 1,71; 74-78% trade tetap; null acak p 0,006 / 0,014.
  Backtest 5m-32 2023-26: 19,9 -> 17,6 trade/bln, PF 1,56 -> 1,71, DD 27,2R -> 18,3R, Calmar 2,87 -> 4,53
  (aturan dipilih setelah melihat data: perkirakan live 20-30% lebih lemah). Delta BTC 2j & OI 24j hanya dicatat (confirm_shadow.csv).
OB (BUY + SELL, journal key 'ob', 12 Des 2026), dicek tiap tutup H1 di semua koin USDT likuid (rata-rata volume 30 hari >= $20 jt):
  Zona     = order block H1: candle tutup melewati swing terakhir (fractal 3, BOS); order block = BODY candle lawan terakhir
             (maks 6 candle sebelum BOS); gerakannya meninggalkan fair value gap (candle ketiga paling lambat 1 candle sesudah BOS).
  Arah     = BUY hanya bila close D1 koin > EMA50(D1), SELL hanya bila di bawah.
  Entry    = LIMIT di TENGAH order block, baru dipasang setelah FVG lengkap; hidup sampai akhir candle H1 pertama yang menyentuh zona
             (maks 72 jam); tidak ada limit 04:00-08:00 UTC; SL ikut dipasang bersama limit, TP begitu terisi.
  Exit     = SL = 1,5 × ATR14(H1) (0,25%..5%) · TP = 2,0 × risiko (Pure 1:2) · tanpa tutup paksa.
  Batas    = maks 12 posisi OB, maks 4 searah (terpisah dari gross_r_max).
  Backtest 404 koin 5m, Jan 2023 – Nov 2026 (aturan bebas look-ahead, tanpa tutup paksa): 162 trade/bln · WR 42% · PF 1,27
  (2023-24 1,23 / 2025-26 1,32) · DD 32R. Riset: research_library/experiments/btc_intraday_claude/ob_fix_notime.py.
Semua: risiko per trade sama (risk_percent / risk_usdt dari website, default 0,50% saldo = $2 di $400), maks 6 posisi per sisi
(maks gross_r_max = 12 bersamaan untuk P12S + P12B; OB punya batas sendiri: 12, maks 4 searah), maks 1 posisi per koin (One-Way Mode), 100% murni SL/TP tanpa auto-close.
Backtest PAIR A FINAL Jan 2021 – Okt 2026 (biaya + slippage + funding nyata, 6×0,5R per sisi, 0 mismatch, 0 look-ahead):
  M30-155 : 37,2 trade/bln · WR 41,6% · PF 1,31 (Harsh 1,23) · +254R · Max DD 17,4R · Calmar 2,50 · 6/6 th · 76% bln hijau.
  Exact 5m: 19,8 trade/bln · WR 46,2% · PF 1,56 (Harsh 1,43) · +129R · Max DD 13,3R · Calmar 2,91 · 4/4 th · 72% bln hijau.
  (Hasil backtest bukan janji hasil live.)

Remote settings (website Atur -> Kontrol bot, dicek tiap ~60 dtk): risiko, on/off & maks posisi P12S / P12B, maks bersamaan, rem, jeda.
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
BOT_VERSION = '2026.12.12.9'
LOCK_PORT = 47219

DEFAULT_CONFIG = {
    "testnet": True,                 # true = demo-fapi.binance.com (uang mainan); false = akun asli
    "api_key": "",                   # isi sendiri, jangan dibagikan
    "api_secret": "",
    "dry_run": True,                 # true = hanya tulis sinyal ke log, tidak pasang order
    "risk_mode": "percent",          # "percent" = % dari saldo USDT, "usdt" = jumlah tetap (diatur dari website)
    "risk_percent": 0.50,            # risiko per trade (% saldo): 0,50% ≈ $2 di $400 (MC P95 DD 31%); 0,75% ≈ $3 (DD 45%)
    "risk_usdt": 2.0,                # risiko per trade (USDT) bila risk_mode = usdt
    "xs_enabled": True,              # P12S: SELL altcoin ALTV2-H4 bergulir + H1 RTx · SL 1,2 ATR (maks 8%) · Pure TP 1:2
    "max_xs_positions": 6,           # maks posisi P12S (default 6, bisa diatur 0..6 di website)
    "xs_risk_mult": 1.0,             # risiko P12S = 1,0 x risiko per trade
    "xb_enabled": True,              # P12B: BUY Top-8 RS24 Market saat BTC +1,8%/2j · SL 2,0 ATR(H1) · Pure TP 1:2
    "max_xb_positions": 6,           # maks posisi P12B (default 6, bisa diatur 0..6 di website)
    "xb_risk_mult": 1.0,             # risiko P12B = 1,0 x risiko per trade
    "ob_enabled": True,              # OB: order block H1 (BUY + SELL searah EMA50 D1 koin) · limit di tengah OB · SL 1,0 ATR(H1) · Pure TP 1:2 · tanpa auto-close
    "max_ob_positions": 12,          # maks posisi OB terbuka bersamaan (default 12, 0..12 di website), terpisah dari gross_r_max
    "max_ob_side": 4,                # maks posisi OB searah (default 4): menahan drawdown saat pasar bergerak serempak
    "ob_risk_mult": 1.0,             # risiko OB = 1,0 x risiko per trade
    "auto_update": True,             # update otomatis (cek tiap jam): hanya file bertanda tangan digital pemilik, versi lebih baru; gagal -> kembali ke versi lama
    "confirm_live": True,            # konfirmasi (10 Des 2026): SELL dilewati bila top trader L/S BTC < 1,15; risiko tetap sama (bisa dimatikan di website)
    "gross_r_max": 12.0,             # maks posisi P12S + P12B terbuka bersamaan (default 12, bisa diatur 1..12 di website); OB dibatasi max_ob_positions
    "stop_balance_usdt": 0,          # rem: tidak buka posisi baru bila saldo Futures di bawah angka ini (0 = mati)
    "max_loss_streak": 25,           # rem kalah beruntun (backtest PAIR A: maks 22 di M30, 15 di 5m); lanjut: python snr_bot.py --reset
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
PV, KEEP, RR, H4_LIMIT, D1_LIMIT = 5, 10, 2.0, 600, 120
# P12S (SELL: ALTV2 H4 rolling 4-phase + H1 Pullback-Retest RTx, SL 1.2*ATR H4, SLmax 8.0%, Pure TP 1:2, ZERO auto-close)
X1S_KEEP, X1S_BODY, X1S_BR, X1S_SLK, X1S_RR = 8, 1.2, 0.45, 1.2, 2.0
X1S_BTC_DROP, X1S_SL_MIN, X1S_SL_MAX, X1S_H1_LONG = 0.03, 0.004, 0.05, 4500   # 12 Dec 2026: SL cap 8% -> 5%
X1S_RT_CNT_MAX, X1S_RT_EXP = 6, 8
X1S_DON, X1S_H1_NEED = 10, 700     # 12 Dec 2026: breakdown = close below the lowest low of the previous 10 rolling-H4 candles
# P12B (BUY: BIGB 2h>=1.8% Top-8 RS24 across full liquid market, Market BUY, SL 2.0*ATR H1, Pure TP 1:2, ZERO auto-close)
X1B_TRIG, X1B_CD_H, X1B_TOPK = 0.018, 4, 8
X1B_SLK, X1B_RR, X1B_SL_MIN, X1B_SL_MAX = 2.0, 2.0, 0.004, 0.12
X1B_H1_LIMIT, X1B_COIN_H1 = 300, 100
M5 = 300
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
STRAT_NAME = {'xs': 'P12S', 'xb': 'P12B', 'iv': 'IFVG', 'sq': 'SQZ', 'bh': 'BIGB', 'a2': 'ALTS', 'snr': 'ALT', 'btc': 'BIG', 'mb': 'MACD', 'lst': 'LISTING', 'z7': 'Z7', 'bz': 'BZ', 'v2s': 'V2B SELL', 'v2b': 'V2B BUY', 'l8': 'L8', 'ob': 'OB'}
EXPIRE_HOURS = {'iv': IV_HOURS, 'sq': SQ_HOURS, 'bh': BH_HOURS, 'a2': A2_HOURS}   # P12S & P12B: ZERO auto-close (not in EXPIRE_HOURS)
PARTS = ('xs', 'xb')                     # market-order parts; OB rests limits on its own path (scan_ob / ob_poll)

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


def roll_h4_from_h1(h1):
    """Aggregate closed 1h candles (oldest first) into rolling 4h candles aligned to the latest closed 1h bar (exact 4-phase rolling H4)."""
    n = len(h1)
    if n < 4: return []
    out = []
    for i in range(n % 4, n, 4):
        g = h1[i:i + 4]
        out.append([g[0][0], g[0][1], max(x[2] for x in g), min(x[3] for x in g), g[-1][4], sum(x[5] for x in g)])
    return out


def x1s_quick_ok(h1_short):
    """Fast pre-filter on the last ~120 H1 bars (~30 rolling H4 bars): red, body/range >= 0.45, close below the previous 10-candle low
    and a body near 1.2 ATR (ATR exactness needs the longer history fetched afterwards)."""
    h4 = roll_h4_from_h1(h1_short)
    if len(h4) < X1S_DON + 15: return False
    k = len(h4) - 1
    o, h, l, c = h4[k][1], h4[k][2], h4[k][3], h4[k][4]
    rng = h - l
    if not (c > 0 and rng > 0 and o > c and (o - c) / rng >= X1S_BR): return False
    if not c < min(r[3] for r in h4[k - X1S_DON:k]): return False
    a4 = wilder(h4, 14)[k]
    return a4 > 0 and (o - c) >= 0.85 * X1S_BODY * a4


def x1s_h4_signal(h4):
    """SELL signal on the LAST closed rolling-H4 candle (12 Dec 2026, replaces the pivot / 'used once' / EMA100<EMA400 rule):
    red candle, body/range >= 0.45, body >= 1.2 * ATR14(H4), close below the lowest low of the previous 10 rolling-H4 candles.
    Research parity: strat_repair_claude/simple_sell_retest.py (Donchian 10 + the unchanged H1 retest). Returns (atr4, body_atr, level) or None."""
    n = len(h4)
    if n < 100: return None
    k = n - 1
    o, h, l, c = h4[k][1], h4[k][2], h4[k][3], h4[k][4]
    rng = h - l
    if not (c > 0 and rng > 0 and o > c and (o - c) / rng >= X1S_BR): return None
    a4 = wilder(h4, 14)[k]
    if not (a4 > 0 and (o - c) >= X1S_BODY * a4): return None
    lvl = min(r[3] for r in h4[k - X1S_DON:k])
    if not c < lvl: return None
    return a4, (o - c) / a4, lvl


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
    and 2h return >= 1.8%. Cooldown (4h) is enforced by caller. Returns (r2, r24) or None."""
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


def closed_klines(api, sym, interval, limit, now_s, end_ms=None):
    params = {'symbol': sym, 'interval': interval, 'limit': limit}
    if end_ms is not None: params['endTime'] = int(end_ms)
    rows = api.get('/fapi/v1/klines', params)
    return [[int(r[0]) // 1000, float(r[1]), float(r[2]), float(r[3]), float(r[4]), float(r[7])] for r in rows if int(r[6]) // 1000 < now_s]


def closed_klines_paged(api, sym, interval, total, now_s):
    """Fetch >1500 closed klines (oldest first) using Binance endTime pagination (max 1500 per call)."""
    out = []; end_ms = None
    while len(out) < total:
        lim = min(1500, total - len(out) + (1 if end_ms is None else 0))
        params = {'symbol': sym, 'interval': interval, 'limit': lim}
        if end_ms is not None: params['endTime'] = int(end_ms)
        rows = api.get('/fapi/v1/klines', params)
        if not rows: break
        batch = [[int(r[0]) // 1000, float(r[1]), float(r[2]), float(r[3]), float(r[4]), float(r[7])] for r in rows if int(r[6]) // 1000 < now_s]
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


def confirm_snapshot(sym, side, at_ms):
    """Confirmation data at the signal (10 Dec 2026). With confirm_live on, confirm_weight() turns it into skip / risk weight.
    Same definitions as the research (confirm_lab + confirm_lab_gemini), only data stamped before the H1 close:
      top  = BTC top-trader long/short POSITION ratio (= sum_toptrader_long_short_ratio in Binance metrics); SELL ok when >= 1.15
      d2   = BTC perp delta% over the 12 closed 5m candles before the H1 close = (2*taker_buy - volume) / volume
             SELL ok when <= -8%, BUY ok when >= +10%
      oi24 = coin open interest change over 24h; SELL ok when <= -6%
    score = d2 ok + oi24 ok (SELL 0..2, BUY 0..1)."""
    def g(path, params):
        r = requests.get(PUB + path, params=params, timeout=8); r.raise_for_status(); return r.json()
    def last(path, sym_, end_ms, key):
        rows = [x for x in g(path, {'symbol': sym_, 'period': '5m', 'limit': 3, 'endTime': end_ms - 1}) if int(x['timestamp']) < end_ms]
        if not rows or end_ms - int(rows[-1]['timestamp']) > 6 * 3_600_000: return None
        return float(rows[-1][key])
    out = {'top': None, 'd2': None, 'oi24': None}
    try: out['top'] = last('/futures/data/topLongShortPositionRatio', 'BTCUSDT', at_ms, 'longShortRatio')
    except Exception as e: log.warning('Konfirmasi top trader gagal: %s', e)
    try:
        k = [x for x in g('/fapi/v1/klines', {'symbol': 'BTCUSDT', 'interval': '5m', 'startTime': at_ms - 2 * 3_600_000, 'endTime': at_ms - 1, 'limit': 30}) if int(x[0]) < at_ms]
        v = sum(float(x[5]) for x in k); tb = sum(float(x[9]) for x in k)
        if len(k) >= 20 and v > 0: out['d2'] = (2 * tb - v) / v
    except Exception as e: log.warning('Konfirmasi delta BTC gagal: %s', e)
    if side == 'SELL':
        try:
            a, b = last('/futures/data/openInterestHist', sym, at_ms, 'sumOpenInterest'), last('/futures/data/openInterestHist', sym, at_ms - 24 * 3_600_000, 'sumOpenInterest')
            if a and b: out['oi24'] = a / b - 1
        except Exception as e: log.warning('Konfirmasi OI %s gagal: %s', sym, e)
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
    if side == 'SELL': parts.append(f"OI 24j {pct(oi)}{mk(out['oi_ok'])}")
    out['text'] = f"Konf: {' '.join(parts)} skor {out['score']}/{out['max']}"
    return out


def confirm_weight(side, c):
    """LIVE confirmation rule (owner's choice 10 Dec 2026: same risk on every trade, filter only).
    SELL: skip when BTC top-trader L/S < 1.15 (backtest 5m-32 2023-26: PF 1.56 -> 1.71, DD 27.2R -> 18.3R, Calmar 2.87 -> 4.53).
    BUY : unchanged. Risk is never scaled. A missing top-trader value never skips a trade.
    BTC delta 2h and coin OI 24h are still logged (score) for a later review."""
    if side == 'SELL' and c.get('top') is not None and not c.get('top_ok'): return 0.0
    return 1.0


def shadow_write(at_ms, sym, side, strat, status, c):
    """one line per signal (also skipped / dry-run ones) in confirm_shadow.csv next to the bot"""
    try:
        new = not os.path.exists(SHADOW_FILE)
        with open(SHADOW_FILE, 'a', encoding='utf-8') as f:
            if new: f.write('h1_close_utc,symbol,side,part,status,btc_top_ls,btc_delta_2h,coin_oi_24h,top_ok,score,score_max,weight\n')
            fx = lambda x: '' if x is None else f'{x:.5f}'
            f.write(','.join([datetime.fromtimestamp(at_ms / 1000, timezone.utc).strftime('%Y-%m-%d %H:%M'), sym, side, STRAT_NAME[strat], status,
                              fx(c.get('top')), fx(c.get('d2')), fx(c.get('oi24')), str(int(bool(c.get('top_ok')))) if side == 'SELL' else '',
                              str(c.get('score', '')), str(c.get('max', '')), str(c.get('w', ''))]) + '\n')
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


class Bot:
    def __init__(self, cfg):
        self.cfg, self.api, self.st = cfg, Binance(cfg), load_state()
        self.st.setdefault('positions', {})
        self.st.setdefault('x1s_watch', {})
        self.st.setdefault('pending_limits', {})
        self.filters = {}
        self.base = {k: (list(v) if isinstance(v, list) else v) for k, v in ((k, cfg.get(k)) for k in self.REMOTE)}   # values from the config file
        self.paused = False; self.ctl_at = 0
        self.liq = {'day': -1, 'syms': [], 'd1_dn': {}}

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
        """liquid USDT perpetual coins (30-day average quote volume >= min_volume_usdt), refreshed once per UTC day.
        Also caches D1 close < EMA50(D1) per coin so hourly X1S scans need zero extra D1 API calls."""
        day = now_s // 86400
        if self.liq.get('day') == day: return self.liq['syms']
        try: tick = {t['symbol']: float(t['quoteVolume']) for t in self.api.get('/fapi/v1/ticker/24hr')}
        except RuntimeError as e:
            log.warning('Daftar volume tidak terbaca (%s)', e); return self.liq['syms']
        mn = float(self.cfg['min_volume_usdt']); out = []; d1_dn = {}
        for sym in [x for x in getattr(self, 'all_coins', []) if tick.get(x, 0) >= 0.25 * mn]:
            try:
                d1 = closed_klines(self.api, sym, '1d', D1_LIMIT, now_s)
                if len(d1) >= 20 and sum(r[5] for r in d1[-30:]) / min(30, len(d1)) >= mn:
                    out.append(sym)
                    if len(d1) >= 60:
                        cl = [r[4] for r in d1]
                        d1_dn[sym] = bool(cl[-1] < ema_last(cl, 50))
            except Exception as e:
                log.warning('%s: %s', sym, e)
            time.sleep(0.05)
        self.liq = {'day': day, 'syms': out, 'd1_dn': d1_dn}
        log.info('%d koin likuid hari ini (%d di bawah EMA50 D1)', len(out), sum(1 for v in d1_dn.values() if v))
        return out

    def btc_24h(self, now_s):
        """BTC 24h return on closed H1 candles; None if unreadable."""
        try:
            h1 = closed_klines(self.api, 'BTCUSDT', '1h', 30, now_s)
            if len(h1) < 26 or now_s - (h1[-1][0] + H1) > 600: return None
            return h1[-1][4] / h1[-25][4] - 1
        except Exception as e:
            log.warning('BTC H1 tidak terbaca (%s): filter BTC X1S tidak dipakai', e); return None

    # ----- signals (PAIR A FINAL: P12S SELL + P12B BUY, 100% Market, Pure 1:2, ZERO auto-close) -----
    def scan_x1s(self, now_s, h1_close_ts):
        """P12S SELL at every H1 close:
        1) Replay closed H1 bars since sig_ts on active watches (crash/restart-proof: first green H1 bar within 6h,
           then H1 close < green_low within 8h -> Market SELL, SL 1.2*ATR H4 with SLmax 8.0%, TP 2.0R).
        2) Scan liquid altcoins (D1 < EMA50) for fresh rolling-H4 ALTV2 breakdown signals to start new watches."""
        if not self.cfg.get('xs_enabled') or int(self.cfg.get('max_xs_positions') or 0) <= 0: return []
        watch = self.st.setdefault('x1s_watch', {})
        cands = []
        # Step 1: evaluate existing watches deterministically across all closed H1 bars since sig_ts
        for sym, w in list(watch.items()):
            sig_ts = int(w['sig_ts'])
            age_h = (h1_close_ts - sig_ts) // H1
            if age_h <= 0: continue
            if age_h > X1S_RT_EXP:
                log.info('P12S watch %s kedaluwarsa (>%d jam)', sym, X1S_RT_EXP)
                del watch[sym]; continue
            try:
                h1 = closed_klines(self.api, sym, '1h', 12, now_s)
                if not h1 or h1[-1][0] + H1 != h1_close_ts: continue
                # Replay bars strictly after sig_ts up to h1_close_ts so a VPS reboot never misses the green bar
                green_low = w.get('green_low')
                green_ts = int(w.get('green_ts') or 0)
                fired_earlier = False
                for bar in h1:
                    bt_close = bar[0] + H1
                    if bt_close <= sig_ts or bt_close > h1_close_ts: continue
                    bar_age = (bt_close - sig_ts) // H1
                    _, o1, _, l1, c1, _ = bar
                    if green_low is None:
                        if bar_age <= X1S_RT_CNT_MAX and c1 > o1:
                            green_low = l1; green_ts = bt_close
                            w['green_low'] = green_low; w['green_ts'] = green_ts
                            log.info('P12S watch %s: bar H1 hijau terbentuk (low %s), tunggu jebol di bawahnya', sym, green_low)
                    elif bt_close > green_ts and c1 < float(green_low):
                        if bt_close == h1_close_ts:
                            sl = c1 + X1S_SLK * float(w['atr4'])
                            sl_frac = (sl - c1) / c1
                            if X1S_SL_MIN <= sl_frac <= X1S_SL_MAX:
                                cands.append((float(w['body']), sym, (sym, 'SELL', sl, c1, float(green_low), 'xs', {'rr': X1S_RR})))
                            else:
                                log.info('P12S %s dilewati: jarak SL %.2f%% di luar batas %.1f%%..%.1f%%', sym, sl_frac * 100, X1S_SL_MIN * 100, X1S_SL_MAX * 100)
                        fired_earlier = True
                        break
                if fired_earlier or (green_low is None and age_h >= X1S_RT_CNT_MAX) or age_h >= X1S_RT_EXP:
                    del watch[sym]
            except Exception as e:
                log.warning('P12S retest %s: %s', sym, e)
            time.sleep(0.03)
        save_state(self.st)

        # Step 2: scan for new rolling-H4 ALTV2 breakdown signals (anti-flush BTC 24h >= -3%)
        drop = self.btc_24h(now_s)
        if drop is not None and drop < -X1S_BTC_DROP:
            log.info('P12S scan baru ditahan: BTC turun %.1f%% dalam 24 jam', drop * 100)
        else:
            coins = self.liquid_coins(now_s)
            d1_dn = self.liq.get('d1_dn', {})
            for sym in coins:
                if sym == 'BTCUSDT' or sym in watch or not d1_dn.get(sym): continue
                try:
                    h1s = closed_klines(self.api, sym, '1h', 120, now_s)
                    if not h1s or h1s[-1][0] + H1 != h1_close_ts: continue
                    if not x1s_quick_ok(h1s): continue
                    h1_full = closed_klines(self.api, sym, '1h', X1S_H1_NEED, now_s)
                    if not h1_full or h1_full[-1][0] + H1 != h1_close_ts: continue
                    sig = x1s_h4_signal(roll_h4_from_h1(h1_full))
                    if sig:
                        atr4, body_atr, piv_lvl = sig
                        watch[sym] = {'sig_ts': h1_close_ts, 'atr4': atr4, 'body': body_atr, 'level': piv_lvl, 'green_low': None, 'green_ts': 0}
                        log.info('P12S sinyal H4 baru %s (jebol low 10 candle %s, body %.2f ATR): mulai pantau H1 retest', sym, piv_lvl, body_atr)
                except Exception as e:
                    log.warning('P12S scan %s: %s', sym, e)
                time.sleep(0.04)
            save_state(self.st)

        cands.sort(key=lambda x: (-x[0], x[1]))
        return [x[2] for x in cands]

    def scan_x1b(self, now_s, h1_close_ts):
        """P12B BUY at every H1 close: BTC uptrend (D1>EMA50 & H1>EMA200) + 2h return >= 1.8% (4h cooldown) ->
        rank ALL liquid non-BTC altcoins by RS24 FIRST (exact full-market parity), take Top-8, then Market BUY
        with SL 2.0*ATR14(H1) (0.4%..12%) and Pure TP 2.0R (NO limit, NO partial, NO BE, ZERO auto-close)."""
        if not self.cfg.get('xb_enabled') or int(self.cfg.get('max_xb_positions') or 0) <= 0: return []
        if h1_close_ts - int(self.st.get('xb_btc_cd') or 0) < X1B_CD_H * H1: return []
        try:
            h1 = closed_klines(self.api, 'BTCUSDT', '1h', X1B_H1_LIMIT, now_s)
            if not h1 or h1[-1][0] + H1 != h1_close_ts: return []
            d1 = closed_klines(self.api, 'BTCUSDT', '1d', D1_LIMIT, now_s)
            trig = x1b_btc_trigger(h1, d1)
        except Exception as e:
            log.warning('P12B BTC: %s', e); return []
        if trig is None: return []
        r2, btc_r24 = trig
        self.st['xb_btc_cd'] = h1_close_ts; save_state(self.st)
        if self.cfg.get('confirm_live', True):
            crowded, v, mean = btc_retail_crowded(h1_close_ts * 1000)
            if crowded:
                log.info('P12B pemicu BTC +%.2f%% DILEWATI: L/S ritel BTC %.3f di atas rata-rata 30 hari %.3f (ritel ramai long)', r2 * 100, v, mean); return []
            if v is not None: log.info('P12B: L/S ritel BTC %.3f <= rata-rata 30 hari %.3f, lanjut', v, mean)
        log.info('P12B pemicu BTC: +%.2f%% dalam 2 jam (BTC 24j %+.2f%%), peringkat Top-%d RS24 seluruh altcoin likuid', r2 * 100, btc_r24 * 100, X1B_TOPK)
        ranked = []
        for sym in self.liquid_coins(now_s):
            if sym == 'BTCUSDT': continue
            try:
                c1 = closed_klines(self.api, sym, '1h', X1B_COIN_H1, now_s)
                if len(c1) < 26 or c1[-1][0] + H1 != h1_close_ts: continue
                cl = c1[-1][4]
                a1 = wilder(c1, 14)[-1]
                if not (cl > 0 and a1 > 0): continue
                rs24 = (cl / c1[-25][4] - 1) - btc_r24
                sd = X1B_SLK * a1
                ranked.append((rs24, sym, cl, sd))
            except Exception as e:
                log.warning('P12B %s: %s', sym, e)
            time.sleep(0.04)
        # Rank across ALL liquid coins FIRST, take Top-8, then validate SL range (exact backtest parity)
        ranked.sort(key=lambda x: (-x[0], x[1]))
        sigs = []
        for rs24, sym, cl, sd in ranked[:X1B_TOPK]:
            if X1B_SL_MIN <= sd / cl <= X1B_SL_MAX:
                sigs.append((sym, 'BUY', cl - sd, cl, round(rs24 * 100, 2), 'xb', {'rr': X1B_RR}))
        return sigs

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
            except RuntimeError: return ''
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
        pend = self.st.setdefault('pending_limits', {})
        busy = set(own) | set(pend) | set(self.st.get('ob_setups') or {}) | {s for s, a in live.items() if a != 0}
        n_side = {g: ({k for k, v in own.items() if strat_of(v) == g} | {k for k, v in pend.items() if v.get('strat') == g}) for g in PARTS}
        cap = {p: int(self.cfg.get(f'max_{p}_positions') or 0) if self.cfg.get(f'{p}_enabled') else 0 for p in PARTS}
        gross_max = float(self.cfg.get('gross_r_max') or 0)
        GP = ('xs', 'xb')                                           # the total cap covers P12S + P12B; OB has its own caps (max_ob_positions / max_ob_side)
        gross = sum(float(v.get('w', 1.0)) for v in own.values() if strat_of(v) in GP) + sum(float(v.get('w', 1.0)) for v in pend.values() if v.get('strat') in GP)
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
        at_ms = int((hb if hb else time.time() // H1 * H1) * 1000)
        for sym, side, sl, close, level, strat, meta in sigs:
            if sym in busy: continue
            nm = STRAT_NAME[strat]
            cf = confirm_snapshot(sym, side, at_ms)
            cw = confirm_weight(side, cf) if self.cfg.get('confirm_live', True) else 1.0
            cf['w'] = cw
            log.info('%s %s %s %s -> %s', nm, side, sym, cf['text'], 'DILEWATI (top trader BTC < 1,15)' if cw == 0 else 'lolos')
            if cw == 0:
                shadow_write(at_ms, sym, side, strat, 'lewat_konfirmasi', cf); continue
            if not self.cfg['dry_run'] and len(n_side[strat]) >= cap[strat]:
                shadow_write(at_ms, sym, side, strat, 'lewat_maks', cf)
                log.info('Sinyal %s %s %s dilewati: sudah %d posisi %s', nm, side, sym, len(n_side[strat]), nm); continue
            w = float(self.cfg.get(f'{strat}_risk_mult') or 0) * cw
            if not w > 0: shadow_write(at_ms, sym, side, strat, 'mati', cf); continue
            if not self.cfg['dry_run'] and strat in GP and gross_max > 0 and gross + w > gross_max + 1e-9:
                shadow_write(at_ms, sym, side, strat, 'lewat_maks', cf)
                log.info('Sinyal %s %s %s dilewati: sudah %.0f posisi terbuka (maks %.0f)', nm, side, sym, gross, gross_max); continue
            why = f'H1 retest jebol low {level}' if strat == 'xs' else f'BTC +1,8% · Top-8 RS24 ({level:+.1f}%)' if strat == 'xb' else f"BTC +{meta.get('br2', 0) * 100:.2f}%/2j · div {level:.2f}"
            log.info('Sinyal %s %s %s: harga %s, %s', nm, side, sym, close, why)
            ok = False
            for _ in range(4):    # P12S/P12B go first: when resting OB limits hold the margin, free it (farthest limit first) and try again
                try:
                    ok = self.open_pos(sym, side, sl, close, strat, w, rr=meta.get('rr', RR), confirm=cf); break
                except RuntimeError as e:
                    if is_margin_err(e) and self.ob_free_margin(nm): continue
                    log.error('%s: order gagal: %s', sym, e); break
            else: log.error('%s: order gagal: margin tetap kurang setelah limit OB dibatalkan', sym)
            shadow_write(at_ms, sym, side, strat, 'buka' if ok else ('dry_run' if self.cfg['dry_run'] else 'gagal'), cf)
            busy.add(sym)
            if ok:
                n_side[strat].add(sym)
                if strat in GP: gross += w

    def prep_symbol_margin_lev(self, sym, sl_frac):
        if self.cfg.get('margin_isolated', True):
            try: self.api.post('/fapi/v1/marginType', {'symbol': sym, 'marginType': 'ISOLATED'})
            except RuntimeError as e:
                if '-4046' not in str(e): log.warning('%s: margin isolated: %s', sym, e)
        if self.cfg.get('leverage_auto', True):
            lev = int(max(2, min(20, 0.5 / max(sl_frac, 1e-4))))
            tries = [lev] + [x for x in (10, 5, 3, 2) if x < lev]
        else: tries = [int(self.cfg['leverage'])]
        for lv in tries:
            try: self.api.post('/fapi/v1/leverage', {'symbol': sym, 'leverage': lv}); break
            except RuntimeError as e: log.warning('%s: leverage %dx: %s', sym, lv, e)

    def manage_pending(self):
        """Cancel any leftover pending limit orders from older versions cleanly."""
        pend = self.st.setdefault('pending_limits', {})
        if self.cfg['dry_run'] or not pend: return
        for sym, p in list(pend.items()):
            try: self.api.delete('/fapi/v1/order', {'symbol': sym, 'orderId': p['order_id']})
            except RuntimeError: pass
            del pend[sym]
        save_state(self.st)

    def open_pos(self, sym, side, sl, close, strat, w=1.0, rr=RR, confirm=None):
        """market order, then SL and TP (RR = rr) as Binance algo orders (closePosition). Returns True when open with SL/TP."""
        f = self.filters[sym]
        s = 1 if side == 'BUY' else -1; ex = 'SELL' if side == 'BUY' else 'BUY'
        if not s * (close - sl) > 0: log.warning('%s: SL %.8f di sisi yang salah dari harga %.8f, dilewati', sym, sl, close); return False
        risk = self.risk_usdt() * w
        qty = step_floor(risk / (s * (close - sl)), f['step'])
        qty = min(qty, f['maxQty'])
        if qty < f['minQty'] or qty * close < f['minNotional']:
            log.info('%s: jumlah %.8f di bawah minimum Binance untuk risiko %.2f USDT, dilewati', sym, qty, risk); return False
        if self.cfg['dry_run']:
            log.info('[DRY RUN] %s %s qty %s ~%s SL %s TP %s (RR %s)', side, sym, fmt(qty, f['step']), close, fmt(sl, f['tick']), fmt(close + s * rr * s * (close - sl), f['tick']), rr); return False
        self.prep_symbol_margin_lev(sym, s * (close - sl) / close)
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
        tp = entry + s * rr * s * (entry - sl)
        if s < 0: sl_r = math.ceil(sl / f['tick'] - 1e-9) * f['tick']; tp_r = math.floor(tp / f['tick'] + 1e-9) * f['tick']
        else: sl_r = math.floor(sl / f['tick'] + 1e-9) * f['tick']; tp_r = math.ceil(tp / f['tick'] - 1e-9) * f['tick']
        try:
            a = self.api.post('/fapi/v1/algoOrder', {'algoType': 'CONDITIONAL', 'symbol': sym, 'side': ex, 'type': 'STOP_MARKET', 'triggerPrice': fmt(sl_r, f['tick']),
                                                     'closePosition': 'true', 'workingType': 'CONTRACT_PRICE'})
            b = self.api.post('/fapi/v1/algoOrder', {'algoType': 'CONDITIONAL', 'symbol': sym, 'side': ex, 'type': 'TAKE_PROFIT_MARKET', 'triggerPrice': fmt(tp_r, f['tick']),
                                                     'closePosition': 'true', 'workingType': 'CONTRACT_PRICE'})
        except RuntimeError as e:
            log.error('%s: SL/TP gagal dipasang (%s), order dibersihkan & posisi ditutup demi keamanan', sym, e)
            try: self.api.delete('/fapi/v1/algoOpenOrders', {'symbol': sym})
            except RuntimeError: pass
            notify(self.cfg, f'⚠️ {coin(sym)}: SL/TP gagal dipasang\n{e}\nPosisi langsung ditutup demi keamanan. Cek app Binance.', 'error')
            self.close_now(sym, filled, side); return False
        t = int(time.time())
        ticket = f"{sym}-{o['orderId']}"
        exp = (t + 3600 * EXPIRE_HOURS[strat]) if strat in EXPIRE_HOURS else None
        self.st['positions'][sym] = {'ticket': ticket, 'side': side, 'strat': strat, 'entry': entry, 'sl': sl_r, 'sl0': sl_r, 'tp': tp_r, 'qty': filled, 'opened': t,
                                     'trim_id': trim_id, 'sl_id': a.get('algoId'), 'tp_id': b.get('algoId'), 'w': w, 'expire': exp,
                                     'confirm': {k: v for k, v in (confirm or {}).items() if k != 'text'} or None}
        save_state(self.st)
        log.info('%s %s %s qty %s @ %s | SL %s | TP %s (tanpa auto-close)', STRAT_NAME[strat], side, sym, filled, entry, fmt(sl_r, f['tick']), fmt(tp_r, f['tick']))
        report(self.cfg, {'event': 'open', 'strategy': strat, 'ticket': ticket, 'symbol': sym, 'side': side, 'price': entry, 'sl': sl_r, 'tp': tp_r, 'lot': filled, 'time': t,
                          **({'confirm': confirm['text']} if confirm else {})})
        return True

    def close_now(self, sym, qty, side='SELL'):
        try: self.api.post('/fapi/v1/order', {'symbol': sym, 'side': 'SELL' if side == 'BUY' else 'BUY', 'type': 'MARKET', 'quantity': fmt(qty, self.filters[sym]['step']), 'reduceOnly': 'true'})
        except RuntimeError as e:
            log.error('%s: GAGAL menutup posisi, tutup manual di Binance! (%s)', sym, e)
            notify(self.cfg, f'🚨 {coin(sym)}: GAGAL menutup posisi\n{e}\nTutup manual di app Binance sekarang.', 'error')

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
        self.manage_pending()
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
            pnl, exit_px, reason = 0.0, None, 'manual'
            try:
                pnl = sum(float(x['realizedPnl']) - float(x['commission']) for x in trades if x['commissionAsset'] == 'USDT')
                if closes:
                    q = sum(float(x['qty']) for x in closes); exit_px = sum(float(x['price']) * float(x['qty']) for x in closes) / q
                inc = self.api.get('/fapi/v1/income', {'symbol': sym, 'incomeType': 'FUNDING_FEE', 'startTime': p['opened'] * 1000}, signed=True)
                pnl += sum(float(x['income']) for x in inc)
            except RuntimeError as e:
                log.warning('%s: hasil trade tidak terbaca: %s', sym, e)
            if p.get('trail') or (p.get('partial') and p['partial'].get('be_done')):
                reason = 'tp' if pnl > 0 else 'sl'
            elif exit_px is not None:
                r1 = abs(p.get('sl0', p['sl']) - p['entry'])               # 1R in price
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

    REMOTE = {'risk_mode': ('mode',), 'risk_percent': ('num', 0.1, 5, 2), 'risk_usdt': ('num', 0.5, 500, 2),
              'xs_enabled': ('bool',), 'max_xs_positions': ('num', 0, 6, 0),
              'xb_enabled': ('bool',), 'max_xb_positions': ('num', 0, 6, 0),
              'ob_enabled': ('bool',), 'max_ob_positions': ('num', 0, 12, 0), 'max_ob_side': ('num', 1, 12, 0),
              'gross_r_max': ('num', 1, 12, 0), 'confirm_live': ('bool',), 'auto_update': ('bool',),
              'stop_balance_usdt': ('num', 0, 100000, 0), 'max_loss_streak': ('num', 0, 30, 0),
              'leverage_auto': ('bool',), 'leverage': ('num', 1, 20, 0), 'margin_isolated': ('bool',), 'daily_summary': ('bool',),
              'summary_hours_kst': ('hours',), 'exclude': ('syms',)}
    LABEL = {'risk_mode': 'Cara risiko', 'risk_percent': 'Risiko', 'risk_usdt': 'Risiko USD',
             'xs_enabled': 'P12S', 'max_xs_positions': 'Maks P12S',
             'xb_enabled': 'P12B', 'max_xb_positions': 'Maks P12B',
             'ob_enabled': 'OB', 'max_ob_positions': 'Maks OB', 'max_ob_side': 'Maks OB searah',
             'gross_r_max': 'Maks bersamaan P12S+P12B', 'confirm_live': 'Konfirmasi', 'auto_update': 'Update otomatis',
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
                if k in ('exclude', 'xs_enabled', 'xb_enabled'): reload = True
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
        """cancel pending limits and close every position THIS bot opened at market (reduce-only); manual positions are not touched"""
        self.ob_cancel_all('darurat dari website')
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
        lines = [f"🟢 Bot SELL + BUY + OB (Pure 1:2) aktif · {'TESTNET' if self.cfg['testnet'] else 'akun asli'}" + (' · DRY RUN' if self.cfg['dry_run'] else ''),
                 f"P12S   {'SELL H4 merah kuat jebol low 10 candle + retest H1 · SL 1,2 ATR (≤5%) · Pure 1:2 · maks ' + str(self.cfg['max_xs_positions']) if on('xs') else 'mati'}",
                 f"P12B   {'BUY BIGB +1,8% Top-8 RS24 Market · SL 2,0 ATR · Pure 1:2 · maks ' + str(self.cfg['max_xb_positions']) if on('xb') else 'mati'}",
                 f"OB     {'order block H1 BUY+SELL searah EMA50 D1 · limit tengah OB · SL 1,0 ATR (0,25..5%) · Pure 1:2 · tanpa tutup paksa · maks ' + str(self.cfg['max_ob_positions']) + ' (' + str(self.cfg['max_ob_side']) + ' searah)' if self.ob_on() else 'mati'}",
                 f"Exit   P12S/P12B Market, OB limit · murni SL/TP 1:2 di Binance (NO partial · NO BE · ZERO auto-close)",
                 f"Risiko {self.risk_text()} per trade · maks {int(float(self.cfg.get('gross_r_max') or 0))} posisi P12S+P12B bersamaan",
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
            hb = now_s // H1 * H1
            if hb > self.st.get('last_x1', 0) and now_s - hb >= 20:            # 20 s after every H1 close: P12S (H4 rolling + H1 RTx) & P12B (BIGB 1.8% RS8)
                self.st['last_x1'] = hb; save_state(self.st)
                log.info('H1 %s UTC tutup: cek P12S & P12B', datetime.fromtimestamp(hb, timezone.utc).strftime('%Y-%m-%d %H:%M'))
                s_xs = self.scan_x1s(now_s, hb)
                if s_xs: sigs += s_xs
                s_xb = self.scan_x1b(now_s, hb)
                if s_xb: sigs += s_xb
                if not sigs: log.info('PAIR A: belum ada entry di jam ini (watch P12S: %d).', len(self.st.get('x1s_watch', {})))
                if sigs: self.open_signals(sigs, hb); sigs = []
                try: self.scan_ob(now_s, hb); self.st.pop('ob_err', None)
                except Exception as e:
                    log.exception('Scan OB gagal: %s', e); self.st['ob_err'] = f'scan: {type(e).__name__}: {e}'[:200]
                    try: self.ob_report(now_s)
                    except Exception: pass
            if sigs: self.open_signals(sigs, hb)
            if self.st.get('ob_setups'):
                try: self.ob_poll(); self.ob_place(int(time.time() + self.api.offset / 1000))
                except Exception as e:
                    log.exception('Cek order OB gagal: %s', e); self.st['ob_err'] = f'cek: {type(e).__name__}: {e}'[:200]
            try: self.manage()
            except RuntimeError as e: log.warning('Cek posisi gagal: %s', e)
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
                try: self.api.sync_time(); self.load_symbols()
                except RuntimeError as e: log.warning('%s', e)
                last_sync = time.time()
            resting = any(v.get('order_id') for v in self.st.get('ob_setups', {}).values())
            time.sleep(3 if resting else max(1, min(30, (int(time.time()) // H1 + 1) * H1 + 20 - time.time())))   # 3 s while OB limits rest: SL goes on right after the fill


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
    strat = next((a.split('=', 1)[1] for a in args if a.startswith('strat=')), 'xs')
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
        report(cfg, {'event': 'open', 'strategy': 'xs', 'ticket': tk, 'symbol': 'TESTUSDT', 'side': 'SELL', 'price': 1.2345, 'sl': 1.2716, 'tp': 1.1881, 'lot': 107.8, 'time': t - 7 * 3600})
        report(cfg, {'event': 'close', 'strategy': 'xs', 'ticket': tk, 'symbol': 'TESTUSDT', 'side': 'SELL', 'price': 1.1881, 'profit': 4.98, 'reason': 'tp', 'lot': 107.8, 'time': t})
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
    log.info('Bot P12S + P12B + OB (Pure 1:2 TP/SL) %s mulai', BOT_VERSION)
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
