import contextlib
import io
import json
import os
import sys
import tempfile
import threading
import time
import types
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'public', 'bot'))
import snr_bot

SAVE_STATE = snr_bot.save_state   # the real one: several tests below replace it


class FakeBinance:
    """In-memory /fapi/v1/klines stub matching Binance Futures pagination (oldest-first slice up to endTime)."""

    def __init__(self, rows):
        self.rows = rows
        self.calls = []

    def get(self, path, params=None, signed=False):
        assert path == '/fapi/v1/klines'
        params = params or {}
        limit = int(params['limit'])
        end_ms = params.get('endTime')
        self.calls.append((limit, end_ms))
        if end_ms is None:
            return self.rows[-limit:]
        eligible = [r for r in self.rows if int(r[0]) <= int(end_ms)]
        return eligible[-limit:]


def make_h1_rows(n_closed, include_open=True, start_s=1_700_000_000):
    """Build Binance kline rows: [open_ms, o, h, l, c, vol, close_ms, quote_vol]."""
    rows = []
    total = n_closed + (1 if include_open else 0)
    for i in range(total):
        open_s = start_s + i * 3600
        close_ms = (open_s + 3600) * 1000 - 1
        rows.append([open_s * 1000, '100.0', '101.0', '99.0', '100.5', '10', close_ms, '1000.0'])
    now_s = start_s + n_closed * 3600 + 20  # 20s after the last closed bar; live bar still open
    return rows, now_s


class ClosedKlinesPagedTest(unittest.TestCase):
    def test_fetches_full_4500_closed_bars_when_live_candle_is_open(self):
        rows, now_s = make_h1_rows(4600, include_open=True)
        api = FakeBinance(rows)

        bars = snr_bot.closed_klines_paged(api, 'ICPUSDT', '1h', snr_bot.X1S_H1_LONG, now_s)

        self.assertEqual(len(bars), snr_bot.X1S_H1_LONG)
        self.assertEqual([b[0] for b in bars], sorted(b[0] for b in bars))
        self.assertEqual(len({b[0] for b in bars}), snr_bot.X1S_H1_LONG)
        # Latest returned bar must be the last CLOSED bar (index 4599), never the open bar (index 4600)
        self.assertEqual(bars[-1][0], rows[4599][0] // 1000)
        self.assertGreaterEqual(len(snr_bot.roll_h4_from_h1(bars)), 420)

    def test_stops_cleanly_when_coin_has_shorter_history(self):
        rows, now_s = make_h1_rows(2000, include_open=True)
        api = FakeBinance(rows)

        bars = snr_bot.closed_klines_paged(api, 'NEWUSDT', '1h', snr_bot.X1S_H1_LONG, now_s)

        self.assertEqual(len(bars), 2000)
        self.assertEqual(len(api.calls), 2)

    def test_small_total_returns_exact_closed_count_in_one_call(self):
        rows, now_s = make_h1_rows(500, include_open=True)
        api = FakeBinance(rows)

        bars = snr_bot.closed_klines_paged(api, 'ICPUSDT', '1h', 100, now_s)

        self.assertEqual(len(bars), 100)
        self.assertEqual(len(api.calls), 1)
        self.assertEqual(bars[-1][0], rows[499][0] // 1000)

    def test_p12s_signal_detects_breakdown_from_paged_h1_history(self):
        # 450 rolling H4 bars = 1800 closed H1 bars (> 1500 single-call Binance limit) + 1 live open H1 bar
        start_s = 1_700_000_000
        rows = []
        n_h4 = 450
        for h4_i in range(n_h4):
            base = 200.0 - h4_i * 0.25 if h4_i < 200 else 150.0 - (h4_i - 200) * 0.2
            o, c = base, base - 0.1
            hi, lo = max(o, c) + 0.75, min(o, c) - 0.75
            if h4_i == 435:
                lo = 99.0
            elif 435 < h4_i < 449:
                o, hi, lo, c = 100.5, 101.7, 100.2, 100.4
            elif h4_i == 449:
                # Strong bearish close below the 10-candle low (100.2): body = 4.4 >= 1.2 * ATR (~1.8), body/range >= 0.45
                o, hi, lo, c = 100.4, 100.5, 95.8, 96.0
            for sub in range(4):
                open_s = start_s + (h4_i * 4 + sub) * 3600
                close_ms = (open_s + 3600) * 1000 - 1
                so = o if sub == 0 else (o + (c - o) * (sub / 4))
                sc = c if sub == 3 else (o + (c - o) * ((sub + 1) / 4))
                shi = hi if sub == 0 else max(so, sc)
                slo = lo if sub == 3 else min(so, sc)
                rows.append([open_s * 1000, f'{so:.4f}', f'{shi:.4f}', f'{slo:.4f}', f'{sc:.4f}', '10', close_ms, '1000.0'])
        # Append currently open H1 bar
        open_s = start_s + n_h4 * 4 * 3600
        rows.append([open_s * 1000, '96.0', '96.2', '95.9', '96.1', '1', (open_s + 3600) * 1000 - 1, '100.0'])
        now_s = open_s + 20

        api = FakeBinance(rows)
        h1_full = snr_bot.closed_klines_paged(api, 'ICPUSDT', '1h', snr_bot.X1S_H1_LONG, now_s)
        sig = snr_bot.x1s_h4_signal(snr_bot.roll_h4_from_h1(h1_full))

        self.assertIsNotNone(sig)
        atr4, body_atr, piv_lvl = sig
        # bot 2026.12.12.1: the level is the lowest low of the previous 10 rolling-H4 candles (bars 439..448 = 100.2), no pivot
        self.assertAlmostEqual(piv_lvl, 100.2, places=4)
        self.assertGreaterEqual(body_atr, snr_bot.X1S_BODY)
        self.assertGreater(atr4, 0)


def ob_rows():
    """closed H1 rows [ts, o, h, l, c, qv]: drifting base with ONE swing high (103 at bar 20), then a red order block candle, a strong
    green candle and a BOS candle whose low stays above the order block high (fair value gap complete on the BOS candle)."""
    rows = []
    for i in range(60):
        hi = 101 - 0.001 * i; lo = 99 - 0.001 * i
        if i == 20: hi = 103.0
        rows.append([1_700_000_000 + i * 3600, 100.0, hi, lo, 100.0, 1e6])
    t = rows[-1][0]
    rows.append([t + 3600, 100.5, 100.8, 99.6, 99.8, 1e6])      # order block (red), body 99.8..100.5
    rows.append([t + 7200, 99.9, 102.6, 99.8, 102.5, 1e6])      # strong green, close below the swing high
    rows.append([t + 10800, 102.5, 104.2, 101.0, 104.0, 1e6])   # BOS: close 104 > 103, low 101 > order block high 100.8 = FVG
    return rows


def mirror(rows):
    return [[r[0], 200 - r[1], 200 - r[3], 200 - r[2], 200 - r[4], r[5]] for r in rows]


class OrderBlockDetectTest(unittest.TestCase):
    def test_buy_setup_starts_on_the_bos_candle_with_the_body_middle_as_entry(self):
        sig = snr_bot.ob_detect(ob_rows())
        self.assertEqual(len(sig), 1)
        s = sig[0]
        self.assertEqual(s['side'], 1)
        self.assertAlmostEqual(s['top'], 100.5); self.assertAlmostEqual(s['bot'], 99.8)
        self.assertAlmostEqual(s['entry'], (100.5 + 99.8) / 2)

    def test_no_new_setup_one_candle_later(self):
        rows = ob_rows(); t = rows[-1][0]
        rows.append([t + 3600, 104.0, 104.5, 103.5, 104.2, 1e6])
        self.assertEqual(snr_bot.ob_detect(rows), [])

    def test_sell_is_the_mirror(self):
        sig = snr_bot.ob_detect(mirror(ob_rows()))
        self.assertEqual(len(sig), 1)
        self.assertEqual(sig[0]['side'], -1)
        self.assertAlmostEqual(sig[0]['top'], 100.2); self.assertAlmostEqual(sig[0]['bot'], 99.5)

    def test_without_fair_value_gap_there_is_no_setup(self):
        rows = ob_rows(); rows[-1][3] = 100.6                     # BOS candle low dips below the order block high: no gap
        self.assertEqual(snr_bot.ob_detect(rows), [])


class ObOrderApi:
    """records calls; algoOrder fails while there is no position, like Binance (-4509)"""
    def __init__(self, sl_fails=False):
        self.calls = []; self.pos = False; self.sl_fails = sl_fails
    def post(self, path, p):
        self.calls.append(('POST', path, dict(p)))
        if path == '/fapi/v1/algoOrder':
            if not self.pos or (self.sl_fails and p['type'] == 'STOP_MARKET'): raise RuntimeError('Binance POST /fapi/v1/algoOrder: -4509')
            return {'algoId': len(self.calls)}
        return {'orderId': 77}
    def get(self, path, p=None, signed=False):
        if path == '/fapi/v2/balance':
            return [{'asset': 'USDT', 'balance': '1000.0'}]
        self.calls.append(('GET', path, dict(p or {}))); return {'executedQty': '6.7', 'status': 'FILLED', 'avgPrice': '87.58'}
    def delete(self, path, p):
        self.calls.append(('DELETE', path, dict(p))); return {}


class ObOrderFlowTest(unittest.TestCase):
    def bot(self, api):
        b = object.__new__(snr_bot.Bot)
        b.api = api; b.st = {'positions': {}, 'ob_setups': {}}; b.paused = False
        b.cfg = {'dry_run': False, 'ob_enabled': True, 'risk_mode': 'usdt', 'risk_usdt': 11.6, 'ob_risk_mult': 1.0, 'max_ob_positions': 12, 'max_ob_side': 4, 'stop_balance_usdt': 0}
        b.filters = {'AAVEUSDT': {'tick': 0.01, 'step': 0.1, 'minQty': 0.1, 'maxQty': 9000, 'minNotional': 5}}
        b.prep_symbol_margin_lev = lambda *a: None
        self.closed = []; b.close_now = lambda sym, q, side='SELL': self.closed.append((sym, q, side))
        snr_bot.save_state = lambda st: None; snr_bot.report = lambda *a, **k: None; snr_bot.notify = lambda *a, **k: None
        return b

    def setup(self):
        return {'side': -1, 'entry': 87.58, 'sd': 1.73, 'top': 87.67, 'bot': 87.48, 'bos_ts': 0}

    def test_limit_rests_without_a_stop(self):
        api = ObOrderApi(); b = self.bot(api); s = self.setup()
        b.ob_put('AAVEUSDT', s, 1)
        self.assertEqual(s['order_id'], 77); self.assertFalse(s.get('fail'))
        self.assertEqual([c[1] for c in api.calls if c[0] == 'POST'], ['/fapi/v1/order'])

    def test_fill_places_sl_then_tp(self):
        api = ObOrderApi(); b = self.bot(api); s = self.setup(); b.st['ob_setups']['AAVEUSDT'] = s
        b.ob_put('AAVEUSDT', s, 1); api.pos = True; b.ob_place = lambda *a: None; b.ob_report = lambda *a: None
        b.ob_filled('AAVEUSDT', s, {'avgPrice': '87.58'}, 6.7)
        algo = [c[2]['type'] for c in api.calls if c[1] == '/fapi/v1/algoOrder']
        self.assertEqual(algo, ['STOP_MARKET', 'TAKE_PROFIT_MARKET'])
        self.assertTrue(b.st['positions']['AAVEUSDT']['sl_id']); self.assertEqual(self.closed, [])

    def test_fill_without_sl_is_closed(self):
        api = ObOrderApi(sl_fails=True); b = self.bot(api); s = self.setup(); b.st['ob_setups']['AAVEUSDT'] = s
        b.ob_put('AAVEUSDT', s, 1); api.pos = True; b.ob_report = lambda *a: None
        b.ob_filled('AAVEUSDT', s, {'avgPrice': '87.58'}, 6.7)
        self.assertEqual(self.closed, [('AAVEUSDT', 6.7, 'SELL')]); self.assertNotIn('AAVEUSDT', b.st['positions'])
        self.assertNotIn('AAVEUSDT', b.st['ob_setups'])

    def test_old_sl_failures_get_another_try(self):
        api = ObOrderApi(); b = self.bot(api)
        b.st['ob_setups'] = {'AAVEUSDT': {**self.setup(), 'fail': 1}, 'OPUSDT': {**self.setup(), 'fail': 1, 'why': 'di bawah minimum Binance'}}
        b.ob_put = lambda sym, s, now_s=0: s.update(order_id=1); b.ob_report = lambda *a: None; b.ob_counts = lambda: {1: 0, -1: 0}
        b.ob_place(10 * 3600)
        self.assertEqual(b.st['ob_setups']['AAVEUSDT'].get('order_id'), 1); self.assertIsNone(b.st['ob_setups']['OPUSDT'].get('order_id'))


class ObFreeMarginTest(unittest.TestCase):
    def test_farthest_ob_limit_is_cancelled_for_p12(self):
        api = ObOrderApi(); b = ObOrderFlowTest.bot(ObOrderFlowTest(), api)
        api.get = lambda path, p, signed=False: {'price': {'AAVEUSDT': '86.0', 'OPUSDT': '0.05'}[p['symbol']]}
        b.st['ob_setups'] = {'AAVEUSDT': {'order_id': 1, 'px': 87.58, 'side': -1}, 'OPUSDT': {'order_id': 2, 'px': 0.0614, 'side': -1}}
        self.assertTrue(b.ob_free_margin('P12S'))
        self.assertIsNone(b.st['ob_setups']['OPUSDT']['order_id']); self.assertEqual(b.st['ob_setups']['AAVEUSDT']['order_id'], 1)
        self.assertGreater(b.st['ob_setups']['OPUSDT']['wait_until'], 0)

    def test_nothing_to_free(self):
        b = ObOrderFlowTest.bot(ObOrderFlowTest(), ObOrderApi())
        self.assertFalse(b.ob_free_margin('P12S'))

    def test_margin_error_detected(self):
        self.assertTrue(snr_bot.is_margin_err(RuntimeError('Binance POST /fapi/v1/order: -2019 Margin is insufficient.')))
        self.assertFalse(snr_bot.is_margin_err(RuntimeError('-4509 TIF GTE')))


class ObSl10MigrationTest(unittest.TestCase):
    def test_resting_setup_moves_to_one_atr_and_is_replaced(self):
        api = ObOrderApi(); b = ObOrderFlowTest.bot(ObOrderFlowTest(), api)
        b.st['ob_setups'] = {'AAVEUSDT': {**ObOrderFlowTest.setup(None), 'sd': 1.5, 'order_id': 5, 'sl_px': 89.08},
                             'OPUSDT': {**ObOrderFlowTest.setup(None), 'entry': 100.0, 'sd': 0.3, 'order_id': 6}}
        placed = []; b.ob_put = lambda sym, s, now_s=0: (placed.append((sym, s['sd'])), s.update(order_id=9))
        b.ob_report = lambda *a: None; b.ob_counts = lambda: {1: 0, -1: 0}
        b.ob_place(10 * 3600)
        self.assertEqual(placed, [('AAVEUSDT', 1.0)])                      # cancelled, then re-placed with the 1.0 ATR size
        self.assertNotIn('OPUSDT', b.st['ob_setups'])                       # 0.2 % SL < 0.25 % minimum: dropped
        self.assertIn(('DELETE', '/fapi/v1/order', {'symbol': 'AAVEUSDT', 'orderId': 5}), api.calls)


class ObSwitchOffTest(unittest.TestCase):
    def test_switching_ob_off_pulls_resting_limits_at_once(self):
        api = ObOrderApi(); b = ObOrderFlowTest.bot(ObOrderFlowTest(), api)
        b.cfg['ob_enabled'] = False; b.st['ob_sl10'] = 1; b.st['ob_fix6'] = 1
        b.st['ob_setups'] = {'AAVEUSDT': {**ObOrderFlowTest.setup(None), 'order_id': 5}}
        b.ob_report = lambda *a: None; b.ob_put = lambda *a, **k: self.fail('must not place while OB is off')
        b.ob_place(10 * 3600)
        self.assertEqual(b.st['ob_setups'], {})
        self.assertIn(('DELETE', '/fapi/v1/order', {'symbol': 'AAVEUSDT', 'orderId': 5}), api.calls)


class V20261214UpgradeTest(unittest.TestCase):
    def test_defaults_and_remote_bounds_for_direct_p12s_and_sqza(self):
        self.assertEqual(snr_bot.BOT_VERSION, '2026.12.25.2')
        self.assertEqual(snr_bot.D1_LIMIT, 300)
        self.assertEqual(snr_bot.X1S_DON, 6)
        self.assertEqual(snr_bot.X1S_MIN_VOL, 20_000_000)
        self.assertEqual(snr_bot.BTC_H1_EMA_SELL, 50)
        self.assertEqual(snr_bot.BTC_H1_EMA_BUY, 20)
        self.assertAlmostEqual(snr_bot.X1S_SLK, 1.2, places=6)
        self.assertAlmostEqual(snr_bot.X1S_SL_MIN, 0.015, places=9)
        self.assertAlmostEqual(snr_bot.X1S_SL_MAX, 0.05 * 1.2 / 1.4, places=9)   # same volatility cap as 5% at 1.4 ATR
        self.assertAlmostEqual(snr_bot.X1S_BTC_DROP, 0.05, places=9)
        self.assertEqual((snr_bot.SQZ_HI_WIN, snr_bot.SQZ_VS), (6, 2.0))
        self.assertAlmostEqual(snr_bot.SQZ_BR, 0.45, places=6)
        self.assertEqual(snr_bot.SQZ_CD_H, 4)
        self.assertEqual(snr_bot.DEFAULT_CONFIG['min_volume_usdt'], 20_000_000)
        self.assertAlmostEqual(snr_bot.DEFAULT_CONFIG['risk_percent'], 0.30, places=6)
        self.assertAlmostEqual(snr_bot.DEFAULT_CONFIG['equity_stop_pct'], 0.0, places=6)
        self.assertFalse(snr_bot.DEFAULT_CONFIG['auto_update'])
        self.assertEqual(snr_bot.MAX_SIDE, 3)
        self.assertEqual(snr_bot.DEFAULT_CONFIG['max_xs_positions'], 3)
        self.assertEqual(snr_bot.DEFAULT_CONFIG['max_xb_positions'], 3)
        self.assertEqual(snr_bot.DEFAULT_CONFIG['gross_r_max'], 6.0)
        self.assertEqual(snr_bot.DEFAULT_CONFIG['max_loss_streak'], 30)
        self.assertFalse(snr_bot.DEFAULT_CONFIG['ob_enabled'])
        self.assertEqual(snr_bot.DEFAULT_CONFIG['max_ob_positions'], 0)
        self.assertEqual(snr_bot.STRAT_NAME['xb'], 'SQZ-A')
        self.assertEqual(snr_bot.Bot.REMOTE['risk_percent'], ('num', 0.1, 5, 2))
        self.assertNotIn('confirm_live', snr_bot.Bot.REMOTE)
        self.assertNotIn('auto_update', snr_bot.Bot.REMOTE)
        self.assertEqual(snr_bot.Bot.REMOTE['max_xs_positions'], ('num', 0, 3, 0))
        self.assertEqual(snr_bot.Bot.REMOTE['max_xb_positions'], ('num', 0, 3, 0))
        self.assertEqual(snr_bot.Bot.REMOTE['gross_r_max'], ('num', 1, 6, 0))
        self.assertEqual(snr_bot.Bot.REMOTE['max_loss_streak'], ('num', 0, 40, 0))

    def test_compute_current_funding_mid_interval_and_settlement_hour(self):
        H1_MS = 3_600_000
        t0 = 1_700_006_400_000  # exact UTC hour
        # Mid-interval (3h after settlement with 4ms Binance jitter on fundingTime)
        prem = [
            [t0, '0', '0', '0', '0.0002'],
            [t0 + H1_MS, '0', '0', '0', '0.0004'],
            [t0 + 2 * H1_MS, '0', '0', '0', '0.0006'],
        ]
        # Linearly weighted mean = (1*0.0002 + 2*0.0004 + 3*0.0006) / 6 = 0.0028 / 6 = 0.00046667
        # clamp(0.0001 - 0.00046667, -0.0005, 0.0005) = -0.00036667 -> f_cur = 0.0001
        val = snr_bot.compute_current_funding(prem, t0 + 4, t0 + 3 * H1_MS, 8.0)
        self.assertAlmostEqual(val, 0.0001, places=6)

        # Settlement hour: last_settle_ms == h1_close_ms (+5ms jitter), no bar opened >= settle hour -> uses just-closed bar close
        prem_settle = [[t0 - H1_MS, '0', '0', '0', '-0.0010']]
        # I = 0.0001; I - P = 0.0011 -> clamped to +0.0005 -> f_cur = -0.0010 + 0.0005 = -0.0005
        val_s = snr_bot.compute_current_funding(prem_settle, t0 + 5, t0, 8.0)
        self.assertAlmostEqual(val_s, -0.0005, places=6)

        # Fail-closed when premium bars are missing
        self.assertIsNone(snr_bot.compute_current_funding([], t0, t0, 8.0))

    def test_dual_funding_check_fail_closed_and_ok(self):
        H1_MS = 3_600_000
        h1_close = 1_700_006_400_000
        def fake_get_ok(path, params):
            if path == '/fapi/v1/fundingRate':
                return [
                    {'fundingTime': h1_close - 4 * H1_MS, 'fundingRate': '0.0001'},
                    {'fundingTime': h1_close + 3, 'fundingRate': '0.0002'},
                ]
            return [[h1_close - H1_MS, '0', '0', '0', '0.0008']]
        f_set, f_cur = snr_bot.dual_funding_check('SOLUSDT', h1_close, {}, get_fn=fake_get_ok)
        self.assertAlmostEqual(f_set, 0.0002, places=6)
        self.assertGreater(f_cur, 0.0)

        def fake_get_err(path, params):
            raise RuntimeError('network down')
        self.assertEqual(snr_bot.dual_funding_check('SOLUSDT', h1_close, {}, get_fn=fake_get_err, retry_sleep=0), (None, None))

        # Settlement hour lag: Binance hasn't published the new settlement row yet -> fail-closed
        settle_hr = (h1_close // (8 * H1_MS)) * (8 * H1_MS)
        def fake_get_lag(path, params):
            if path == '/fapi/v1/fundingRate':
                return [{'fundingTime': settle_hr - 8 * H1_MS, 'fundingRate': '0.0001'}]
            return [[settle_hr - H1_MS, '0', '0', '0', '0.0008']]
        self.assertEqual(snr_bot.dual_funding_check('SOLUSDT', settle_hr, {'SOLUSDT': 8.0}, get_fn=fake_get_lag, retry_sleep=0), (None, None))

        # confirm_weight fails closed on SELL when top-trader L/S is missing
        self.assertEqual(snr_bot.confirm_weight('SELL', {'top': None, 'top_ok': False}), 0.0)
        self.assertEqual(snr_bot.confirm_weight('SELL', {'top': 1.20, 'top_ok': True}), 1.0)

    def test_sqza_h1_signal_rules_and_thresholds(self):
        # 170 bars of 60 minutes: flat around 100, high = 101, qv = 1_000_000, tbq = 500_000
        start_s = 1_700_000_000
        bars = [[start_s + i * 3600, 100.0, 101.0, 99.0, 100.0, 1_000_000.0, 500_000.0] for i in range(170)]
        # a higher high 7 hours ago does not matter: only the 6 hours before the last candle count
        bars[-8] = [start_s + 162 * 3600, 100.0, 110.0, 99.0, 100.0, 1_000_000.0, 500_000.0]
        # Last bar breaks above the 6h high (101.0), vs1 >= 2.0, tbr1 = 0.60 >= 0.53
        bars[-1] = [start_s + 169 * 3600, 100.5, 102.5, 100.4, 102.2, 2_500_000.0, 1_500_000.0]
        sig = snr_bot.sqza_h1_signal(bars)
        self.assertIsNotNone(sig)
        atr1, vs1, tbr1, hi24, sl = sig
        self.assertAlmostEqual(hi24, 101.0, places=4)
        self.assertGreaterEqual(vs1, 2.0)
        self.assertAlmostEqual(tbr1, 0.60, places=4)
        self.assertLess(sl, 102.2)

        # Low TBR (< 0.53) -> rejected
        low_tbr = [list(r) for r in bars]
        low_tbr[-1][6] = 1_000_000.0  # 0.50 < 0.53
        self.assertIsNone(snr_bot.sqza_h1_signal(low_tbr))

        # Low volume surge (< 2.0x) -> rejected
        low_vol = [list(r) for r in bars]
        low_vol[-1][5] = 1_900_000.0
        low_vol[-1][6] = 1_140_000.0
        self.assertIsNone(snr_bot.sqza_h1_signal(low_vol))

        # Close does not break the 6h high -> rejected
        no_brk = [list(r) for r in bars]
        no_brk[-1][4] = 100.9
        self.assertIsNone(snr_bot.sqza_h1_signal(no_brk))

        # Weak body ratio (< 0.45) despite breaking high -> rejected (v2026.12.16.1 SQZ_BR = 0.45)
        weak_br = [list(r) for r in bars]
        # open=101.8, high=103.5, low=100.0, close=102.2 -> body=0.4, range=3.5 -> br=0.114 < 0.45
        weak_br[-1] = [start_s + 169 * 3600, 101.8, 103.5, 100.0, 102.2, 2_500_000.0, 1_500_000.0]
        self.assertIsNone(snr_bot.sqza_h1_signal(weak_br))

    def test_scan_x1s_enforces_20m_volume_floor_and_cooldown(self):
        checked = []
        b = object.__new__(snr_bot.Bot)
        b.cfg = {'xs_enabled': True, 'max_xs_positions': 8}
        hb = 1_700_003_600
        b.st = {'xs_cd': {'COOLDOWNUSDT': hb - 3600}}
        b.api = None
        b.btc_24h = lambda now_s: 0.0
        b.btc_h1_ema = lambda now_s, h1_close_ts: (99.0, 100.0, 101.0)
        b.liq = {
            'day': (hb + 20) // 86400,
            'syms': ['LOWVOLUSDT', 'COOLDOWNUSDT', 'MIDVOLUSDT', 'HIGHVOLUSDT'],
            'd1_dn': {'LOWVOLUSDT': True, 'COOLDOWNUSDT': True, 'MIDVOLUSDT': True, 'HIGHVOLUSDT': True},
            'vol30': {'LOWVOLUSDT': 19_000_000.0, 'COOLDOWNUSDT': 60_000_000.0, 'MIDVOLUSDT': 21_000_000.0, 'HIGHVOLUSDT': 60_000_000.0},
            'iv_map': {},
        }
        b.liquid_coins = lambda now_s: b.liq['syms']
        orig_ck = snr_bot.closed_klines
        orig_save = snr_bot.save_state
        try:
            def fake_ck(api, sym, iv, lim, now_s):
                checked.append(sym)
                return []
            snr_bot.closed_klines = fake_ck
            snr_bot.save_state = lambda st: None
            b.scan_x1s(hb + 20, hb)
        finally:
            snr_bot.closed_klines = orig_ck
            snr_bot.save_state = orig_save
        self.assertEqual(sorted(checked), ['HIGHVOLUSDT', 'MIDVOLUSDT'])

    def test_scan_x1s_starts_cooldown_even_when_dual_funding_rejects(self):
        # 2-Lab audit (2026.12.15.1): shape-valid P12S breakdowns start the 4h cooldown even if rejected by funding,
        # preventing late chase re-entries 1-3h later.
        hb = 1_700_611_200
        start_s = hb - 160 * 3600
        # Build 160 closed H1 bars (40 rolling H4 bars): flat ~100, then final 4 H1 bars drop strongly below 10-bar low
        good_bars = []
        for h4_i in range(40):
            o, hi, lo, c = 100.5, 101.2, 100.0, 100.4
            if h4_i == 39:
                # Strong red H4 close below 100.0: body = 3.2 (>= 1.2 * ATR ~1.3), SL = 1.2 * ATR (~1.8%) within 1.5%..4.29%
                o, hi, lo, c = 100.4, 100.5, 97.0, 97.2
            for sub in range(4):
                ts = start_s + (h4_i * 4 + sub) * 3600
                so = o if sub == 0 else (o + (c - o) * (sub / 4))
                sc = c if sub == 3 else (o + (c - o) * ((sub + 1) / 4))
                shi = hi if sub == 0 else max(so, sc)
                slo = lo if sub == 3 else min(so, sc)
                good_bars.append([ts, so, shi, slo, sc, 1_000_000.0, 400_000.0])
        flat_bars = [[start_s + i * 3600, 100.0, 100.5, 99.5, 100.1, 1_000_000.0, 500_000.0] for i in range(160)]

        b = object.__new__(snr_bot.Bot)
        b.cfg = {'xs_enabled': True, 'max_xs_positions': 6}
        b.st = {'xs_cd': {}}
        b.api = None
        b.btc_24h = lambda now_s: 0.0
        b.btc_h1_ema = lambda now_s, h1_close_ts: (99.0, 100.0, 101.0)
        b.liq = {
            'day': (hb + 20) // 86400,
            'syms': ['PASSUSDT', 'NEGFUNDUSDT', 'NOSIGUSDT', 'THINUSDT', 'NODATAUSDT'],
            'd1_dn': {x: True for x in ('PASSUSDT', 'NEGFUNDUSDT', 'NOSIGUSDT', 'THINUSDT', 'NODATAUSDT')},
            'vol30': {x: 80_000_000.0 for x in ('PASSUSDT', 'NEGFUNDUSDT', 'NOSIGUSDT', 'THINUSDT', 'NODATAUSDT')},
            'iv_map': {},
        }
        b.liquid_coins = lambda now_s: b.liq['syms']
        saved = []
        b.market_state = lambda now_s, h: (0.01, 0.08, 90)
        orig_ck = snr_bot.closed_klines
        orig_df = snr_bot.dual_funding_check
        orig_save = snr_bot.save_state
        orig_ls = snr_bot.account_ratio
        try:
            snr_bot.closed_klines = lambda api, sym, iv, lim, now_s: flat_bars if sym == 'NOSIGUSDT' else good_bars
            snr_bot.dual_funding_check = lambda sym, ms, iv_map=None: (-0.0002, -0.0001) if sym == 'NEGFUNDUSDT' else (0.0001, 0.0001)
            asked = []
            snr_bot.account_ratio = lambda sym, ms, top=False: (asked.append((sym, ms, top)), {'PASSUSDT': 2.5, 'THINUSDT': 2.49}.get(sym))[1]
            snr_bot.save_state = lambda st: saved.append(dict(st['xs_cd']))
            sigs = b.scan_x1s(hb + 20, hb)
            # sleepy market (72h spread < 4.5%) or unreadable market: no SELL, but the cooldown still starts (as in the backtest)
            for mkt in ((0.01, 0.044, 90), None):
                b.st['xs_cd'] = {}
                b.market_state = lambda now_s, h, m=mkt: m
                self.assertEqual(b.scan_x1s(hb + 20, hb), [])
                self.assertEqual(b.st['xs_cd'].get('PASSUSDT'), hb)
            del saved[1:]
        finally:
            snr_bot.closed_klines = orig_ck
            snr_bot.dual_funding_check = orig_df
            snr_bot.save_state = orig_save
            snr_bot.account_ratio = orig_ls

        self.assertEqual([s[0] for s in sigs], ['PASSUSDT'])
        self.assertEqual(sigs[0][6]['big'], 2.5)
        # big accounts of the coin below 2.5 long/short, or unreadable: no SELL, but the cooldown starts; read at the H1 close, and only after funding passed
        self.assertEqual(sorted(set(asked)), [(x, hb * 1000, True) for x in ('NODATAUSDT', 'PASSUSDT', 'THINUSDT')])
        self.assertEqual([b.st['xs_cd'].get(x) for x in ('THINUSDT', 'NODATAUSDT')], [hb, hb])
        self.assertAlmostEqual(sigs[0][2] - sigs[0][3], 1.2 * snr_bot.x1s_h4_signal(snr_bot.roll_h4_from_h1(good_bars))[0], places=9)
        # Both PASSUSDT and funding-rejected NEGFUNDUSDT entered the 4h cooldown; NOSIGUSDT did not
        self.assertEqual(b.st['xs_cd'].get('PASSUSDT'), hb)
        self.assertEqual(b.st['xs_cd'].get('NEGFUNDUSDT'), hb)
        self.assertNotIn('NOSIGUSDT', b.st['xs_cd'])
        self.assertEqual(len(saved), 1)

    @staticmethod
    def _m15(close_ts, hours=482, last=(100.5, 102.5, 100.4, 102.2, 2_500_000.0, 1_500_000.0), hi20=101.0):
        """15m candles that end at close_ts: flat hours (high 101, volume 1M per hour), one hour 10 days ago with high hi20, last 60 minutes = last (o, h, l, c, qv, tbq)"""
        out = []
        for k in range(hours):
            o, h, l, c, qv, tb = last if k == hours - 1 else (100.0, hi20 if k == hours - 240 else 101.0, 99.0, 100.0, 1_000_000.0, 500_000.0)
            t0 = close_ts - (hours - k) * 3600
            for i in range(4):
                a, z = o + (c - o) * i / 4, o + (c - o) * (i + 1) / 4
                out.append([t0 + i * 900, a, h if i == 2 else max(a, z), l if i == 0 else min(a, z), z, qv / 4, tb / 4])
        return out

    def test_scan_x1b_every_15_minutes_gates_and_fail_closed(self):
        full = 1_700_611_200; q = full + 900                     # xx:15: the last 60 minutes started at xx-1:15
        b = object.__new__(snr_bot.Bot)
        b.cfg = {'xb_enabled': True, 'max_xb_positions': 6, 'min_volume_usdt': 20_000_000}
        b.st = {'xb_cd': {}}
        b.api = None
        syms = ['SOLUSDT', 'POSFUNDUSDT', 'FARUSDT', 'FARSHORTUSDT', 'DOWNUSDT']
        b.liq = {'day': (q + 20) // 86400, 'syms': syms, 'd1_up20': {x: x != 'DOWNUSDT' for x in syms}, 'vol30': {x: 40_000_000.0 for x in syms}, 'iv_map': {}}
        b.liquid_coins = lambda now_s: b.liq['syms']
        b.market_state = lambda now_s, h: (0.02, 0.0799, 90) if h == full else self.fail('market state must be read at the last full hour')
        b.btc_m15_ema = lambda now_s, ts: (102.0, 100.0) if ts == q else None
        near, far = self._m15(q), self._m15(q, hi20=120.0)       # FAR: 15% under the 20-day high
        orig = (snr_bot.closed_klines, snr_bot.closed_klines_paged, snr_bot.dual_funding_check, snr_bot.save_state, snr_bot.account_ratio)
        fund_ms = []
        try:
            snr_bot.closed_klines = lambda api, sym, iv, lim, now_s: (far if sym.startswith('FAR') else near)[-(lim - 1):]
            snr_bot.closed_klines_paged = lambda api, sym, iv, tot, now_s: (far if sym.startswith('FAR') else near)[-tot:]
            snr_bot.save_state = lambda st: None
            snr_bot.account_ratio = lambda sym, ms, top=False: self.fail('BUY looks at all accounts') if top else 0.55 if sym == 'FARSHORTUSDT' else 1.4
            snr_bot.dual_funding_check = lambda sym, ms, iv_map=None: (fund_ms.append(ms), (0.0001, 0.0002) if sym == 'POSFUNDUSDT' else (-0.0001, -0.0002))[1]
            sigs = b.scan_x1b(q + 20, q)
            # positive funding, 15% under the 20-day high with a normal ratio, and D1 below EMA20 are out; far + crowd short is in
            self.assertEqual(sorted(s[0] for s in sigs), ['FARSHORTUSDT', 'SOLUSDT'])
            self.assertTrue(all(s[1] == 'BUY' and s[5] == 'xb' for s in sigs))
            self.assertEqual(b.st['xb_cd'], {'SOLUSDT': q, 'FARSHORTUSDT': q})
            self.assertEqual(set(fund_ms), {full * 1000})
            # 4 h cooldown: the coin is not looked at again
            self.assertEqual(b.scan_x1b(q + 20, q), [])
            # hot market (median 72h return >= 7%), wild market (72h spread between coins >= 8%) or unreadable market: no BUY
            for mkt in ((0.07, 0.05, 90), (0.02, 0.08, 90), None):
                b.st['xb_cd'] = {}; b.market_state = lambda now_s, h, m=mkt: m
                self.assertEqual(b.scan_x1b(q + 20, q), [])
            b.market_state = lambda now_s, h: (0.02, 0.05, 90)
            # BTC <= EMA20 or unreadable -> blocked
            for e in ((99.5, 100.0), None):
                b.st['xb_cd'] = {}; b.btc_m15_ema = lambda now_s, ts, v=e: v
                self.assertEqual(b.scan_x1b(q + 20, q), [])
            b.btc_m15_ema = lambda now_s, ts: (102.0, 100.0)
            # funding unreadable, account ratio unreadable -> fail closed
            b.st['xb_cd'] = {}; snr_bot.dual_funding_check = lambda sym, ms, iv_map=None: (None, None)
            self.assertEqual(b.scan_x1b(q + 20, q), [])
            b.st['xb_cd'] = {}; snr_bot.dual_funding_check = lambda sym, ms, iv_map=None: (-0.0001, -0.0002); snr_bot.account_ratio = lambda sym, ms, top=False: None
            self.assertEqual([s[0] for s in b.scan_x1b(q + 20, q) if s[0].startswith('FAR')], [])
            # stale candles (last closed 15m candle is not the one that just closed) -> nothing
            b.st['xb_cd'] = {}; b.btc_m15_ema = lambda now_s, ts: (102.0, 100.0)
            self.assertEqual(b.scan_x1b(q + 920, q + 900), [])
        finally:
            snr_bot.closed_klines, snr_bot.closed_klines_paged, snr_bot.dual_funding_check, snr_bot.save_state, snr_bot.account_ratio = orig

    def test_rolling_hour_from_15m_candles(self):
        q = 1_700_611_200 + 1800
        m = self._m15(q)
        h1 = snr_bot.roll_h1_from_m15(m)
        self.assertEqual(len(h1), 482)
        self.assertEqual(h1[-1][0], q - 3600)                     # the last candle is the 60 minutes that end now
        for a, z in zip(h1[-1][1:], (100.5, 102.5, 100.4, 102.2, 2_500_000.0, 1_500_000.0)): self.assertAlmostEqual(a, z, places=6)
        self.assertAlmostEqual(snr_bot.near_20d_high(h1), 102.2 / 101.0 - 1, places=9)
        self.assertIsNone(snr_bot.near_20d_high(h1[-480:]))       # a coin without 20 days of history
        self.assertTrue(snr_bot.sqza_quick_ok(m[-29:]))
        self.assertFalse(snr_bot.sqza_quick_ok(m[-26:]))          # less than 7 hours
        gap = m[:-10] + m[-9:]                                    # one candle missing: only the unbroken run at the end is used
        self.assertEqual(len(snr_bot.roll_h1_from_m15(gap)), 2)

    def test_save_state_survives_parallel_scans_and_a_locked_file(self):
        with tempfile.TemporaryDirectory() as d:
            orig, sl, rep = snr_bot.STATE_FILE, snr_bot.time.sleep, snr_bot.os.replace
            snr_bot.STATE_FILE = os.path.join(d, 'state.json'); fails = [2]; errs = []
            def locked(a, b):                                     # Windows: the file is held for a moment (WinError 5)
                if fails[0] > 0: fails[0] -= 1; raise PermissionError(13, 'Access is denied')
                rep(a, b)
            try:
                snr_bot.time.sleep = lambda x: None; snr_bot.os.replace = locked
                SAVE_STATE({'a': 1}); self.assertEqual(json.load(open(snr_bot.STATE_FILE)), {'a': 1})
                fails[0] = 99
                with self.assertRaises(OSError): SAVE_STATE({'a': 2})
                self.assertEqual(json.load(open(snr_bot.STATE_FILE)), {'a': 1})   # the last good state stays
                snr_bot.os.replace = rep; snr_bot.time.sleep = sl
                st = {'xs_cd': {}, 'xb_cd': {}}
                def work(k):
                    for i in range(200):
                        st[k][f'{k}{i % 90}'] = i
                        if i % 3 == 0: st[k].pop(f'{k}{(i * 7) % 90}', None)
                        try: SAVE_STATE(st)
                        except Exception as e: errs.append(e)
                th = [threading.Thread(target=work, args=(k,)) for k in st]
                for x in th: x.start()
                for x in th: x.join()
                self.assertEqual(errs, []); self.assertEqual(json.load(open(snr_bot.STATE_FILE)), st)
            finally: snr_bot.STATE_FILE, snr_bot.time.sleep, snr_bot.os.replace = orig, sl, rep

    def test_quantile_is_linear_interpolation(self):
        self.assertAlmostEqual(snr_bot.quantile([4, 1, 3, 2], 0.5), 2.5)
        self.assertAlmostEqual(snr_bot.quantile([4, 1, 3, 2], 0.25), 1.75)
        self.assertAlmostEqual(snr_bot.quantile(range(11), 0.75), 7.5)

    def test_market_state_median_spread_and_minimum_coverage(self):
        hb = 1_700_611_200
        b = object.__new__(snr_bot.Bot); b.api = None; b.st = {}
        names = [f'C{i}USDT' for i in range(41)]
        b.liquid_coins = lambda now_s: ['BTCUSDT'] + names
        calls = []
        def fake(api, sym, iv, lim, now_s, end_ms=None):
            calls.append(sym); r = int(sym[1:-4]) / 100 if sym != 'BTCUSDT' else 9.0
            if sym in dead: return []
            return [[hb - (80 - i) * 3600, 1, 1, 1, 100.0 * (1 + r) if i == 79 else 100.0, 1, 1] for i in range(80)]
        orig, orig_notify, told = snr_bot.closed_klines, snr_bot.notify, []; b.cfg = {}
        try:
            snr_bot.notify = lambda cfg, text, level='info': told.append(text) or True
            snr_bot.closed_klines = fake; dead = set()
            med, spread, n = b.market_state(hb + 20, hb)
            self.assertEqual(n, 41)                               # BTC is not counted
            self.assertAlmostEqual(med, 0.20, places=9); self.assertAlmostEqual(spread, 0.20, places=9)
            k = len(calls); b.market_state(hb + 900 + 20, hb); self.assertEqual(len(calls), k)   # one read per hour
            dead = set(names[:20])                                # too few coins readable -> None (both gates stay closed)
            b._mkt_cache = None; self.assertIsNone(b.market_state(hb + 20, hb)); b._mkt_cache = None; b.market_state(hb + 20, hb)
            self.assertEqual(len(told), 1)                        # warned once a day, not at every scan
            dead = set(); full = snr_bot.closed_klines            # one missing candle in every coin must not blind the gate
            snr_bot.closed_klines = lambda *a, **k: [r for r in full(*a, **k) if r[0] != hb - 40 * 3600]
            b._mkt_cache = None; self.assertAlmostEqual(b.market_state(hb + 20, hb)[0], 0.20, places=9)
            snr_bot.closed_klines = lambda *a, **k: [r for r in full(*a, **k) if r[0] != hb - 73 * 3600]   # the candle of 72 hours ago itself: unreadable
            b._mkt_cache = None; self.assertIsNone(b.market_state(hb + 20, hb))
        finally:
            snr_bot.closed_klines, snr_bot.notify = orig, orig_notify

    def test_parallel_scans_read_the_market_once(self):
        hb = 1_700_611_200; b = object.__new__(snr_bot.Bot); b.api = None; b.st = {}; n = [0]
        b.liquid_coins = lambda now_s: [f'C{i}USDT' for i in range(40)]
        def slow(*a, **k): n[0] += 1; time.sleep(0.005); return [[hb - (80 - i) * 3600, 1, 1, 1, 100.0, 1, 1] for i in range(80)]
        orig = snr_bot.closed_klines
        try:
            snr_bot.closed_klines = slow; th = [threading.Thread(target=b.market_state, args=(hb + 20, hb)) for _ in range(2)]
            for x in th: x.start()
            for x in th: x.join()
            self.assertEqual(n[0], 40)
        finally: snr_bot.closed_klines = orig

    def test_unreadable_btc_is_reported_after_four_scans_in_a_row(self):
        b = object.__new__(snr_bot.Bot); b.cfg = {}; b.st = {}; told = []; orig = snr_bot.notify
        try:
            snr_bot.notify = lambda cfg, text, level='info': told.append(text) or online[0]
            online = [False]
            for ok in (False, False, False, True, False, False, False): b.data_ok('xs', ok)
            self.assertEqual(told, [])
            for _ in range(3): b.data_ok('xs', False)
            self.assertEqual(len(told), 3)                        # not delivered (VPS offline): tried again at the next scan
            online[0] = True
            for _ in range(5): b.data_ok('xs', False)
            self.assertEqual(len(told), 4); self.assertIn('P12S', told[0])      # delivered: once a day
        finally: snr_bot.notify = orig

    def test_liquid_list_of_yesterday_stays_when_many_reads_fail(self):
        names = [f'C{i}USDT' for i in range(40)]; day = 1_700_611_200 // 86400; now = day * 86400 + 31 * 60; dead = set(names[:15])
        b = object.__new__(snr_bot.Bot); b.cfg = {'min_volume_usdt': 20_000_000}; b.all_coins = names; b.st = {}
        full = lambda *a, **k: [{'symbol': x, 'quoteVolume': '9e7'} for x in names]; asked = []
        b.api = types.SimpleNamespace(get=full); b.liq = {'day': day - 1, 'syms': ['OLDUSDT']}
        def d1(api, sym, iv, lim, now_s, end_ms=None):
            asked.append(sym)
            if sym in dead: raise RuntimeError('timeout')
            return [[(day - 70 + i) * 86400, 1, 1, 1, 1.0 + i, 5e7, 1] for i in range(70)]
        orig, orig_rq = snr_bot.closed_klines, snr_bot.requests.get
        def offline(*a, **k): raise snr_bot.requests.RequestException('offline')
        try:
            snr_bot.closed_klines = d1; snr_bot.requests.get = offline
            self.assertEqual(b.liquid_coins(now), ['OLDUSDT']); self.assertEqual(b.liq['day'], day - 1)
            dead.clear(); n = len(asked)
            for _ in range(40): self.assertEqual(b.liquid_coins(now, force=True), ['OLDUSDT'])               # the main loop comes by every 30 seconds: no new requests for 5 minutes
            self.assertEqual(len(asked), n)
            b._liq_retry = 0; self.assertEqual(b.liquid_coins(now), sorted(names)); self.assertEqual(b.liq['day'], day)
            b.liq = {'day': day - 1, 'syms': ['OLDUSDT']}; b.api.get = lambda *a, **k: []                    # an empty answer does not empty the list for a day
            self.assertEqual(b.liquid_coins(now), ['OLDUSDT']); self.assertEqual(b.liq['day'], day - 1)
            b.liq = {'day': -1, 'syms': []}; b._liq_retry = 0; dead.update(names[:15]); b.api.get = full     # first start with a bad connection: work with what was read, try again soon
            self.assertEqual(b.liquid_coins(now), sorted(names[15:])); self.assertEqual(b.liq['day'], -1); self.assertTrue(b.liq['d1_up20'][names[20]])
            self.assertEqual(b.liquid_coins(now), sorted(names[15:]))
        finally: snr_bot.closed_klines, snr_bot.requests.get = orig, orig_rq

    def test_request_limit_pause_is_shared_and_orders_survive_a_429(self):
        clock = [1_700_611_200.0, 50.0]; slept = []; sent = []; answers = []                # wall clock, monotonic clock
        class Session:
            def request(self, method, url, params=None, timeout=None):
                sent.append((method, url.split('.com')[1])); a = answers.pop(0) if answers else (200, {}, {'ok': 1})
                if a == 'down': raise snr_bot.requests.RequestException('down')
                return types.SimpleNamespace(status_code=a[0], headers=a[1], json=lambda: a[2], text='')
        api = snr_bot.Binance({'testnet': False, 'api_key': 'k', 'api_secret': 's'}); api._local.s = Session()
        orig = snr_bot.time.time, snr_bot.time.sleep, snr_bot.time.monotonic, snr_bot.random.random
        def nap(x): slept.append(round(x, 1)); clock[0] += x; clock[1] += x
        try:
            snr_bot.time.time = lambda: clock[0]; snr_bot.time.sleep = nap; snr_bot.time.monotonic = lambda: clock[1]; snr_bot.random.random = lambda: 0.0
            answers[:] = [(429, {'Retry-After': '7'}, {}), (200, {}, {'algoId': 5})]
            self.assertEqual(api.post('/fapi/v1/algoOrder', {'x': 1})['algoId'], 5)          # refused before execution: the stop goes again after the pause
            self.assertEqual((len(sent), slept), (2, [7.5]))
            sent.clear(); answers[:] = ['down']
            with self.assertRaises(RuntimeError): api.post('/fapi/v1/order', {'x': 1})        # connection lost: the order may exist, never sent twice
            self.assertEqual(len(sent), 1)
            sent.clear(); slept.clear(); answers[:] = [(200, {'X-MBX-USED-WEIGHT-1M': '1900'}, {'ok': 1})]; clock[0] = 1_700_611_240.0
            api.get('/fapi/v1/klines'); api.get('/fapi/v2/positionRisk', signed=True); api.get('/fapi/v1/ticker/price'); api.post('/fapi/v1/order', {}); self.assertEqual(slept, [])
            api.get('/fapi/v1/klines'); self.assertEqual(slept, [21.5])                        # candles wait for the next minute; orders, position checks and the price for the SL rescue did not
            slept.clear(); clock[0] = 1_700_611_320.0 + 20; answers[:] = [(429, {'Retry-After': '1', 'X-MBX-USED-WEIGHT-1M': '2400'}, {})]
            api.get('/fapi/v1/klines'); self.assertEqual(slept, [41.5])                        # a short pause does not send candles back into a full minute
            answers[:] = [(429, {'Retry-After': '30'}, {})] * 3
            with self.assertRaises(RuntimeError): api.get('/fapi/v1/time')
            clock[0] -= 50; self.assertAlmostEqual(api._wait_s('/fapi/v1/order'), 30.5, places=6); clock[0] += 50; clock[1] += 31     # a corrected VPS clock does not change the pause
            sent.clear(); answers[:] = [(418, {'Retry-After': '180'}, {})]
            for _ in range(5):
                with self.assertRaises(RuntimeError): api.get('/fapi/v1/klines')
            self.assertEqual(len(sent), 1)                                                     # banned: nothing more is sent until the ban is over
            clock[0] += 181; clock[1] += 181; self.assertEqual(api.get('/fapi/v1/klines'), {'ok': 1})
        finally: snr_bot.time.time, snr_bot.time.sleep, snr_bot.time.monotonic, snr_bot.random.random = orig

    def test_used_weight_belongs_to_the_minute_of_the_request(self):
        api = snr_bot.Binance({'testnet': False, 'api_key': 'k', 'api_secret': 's'})
        seen = lambda used, minute: (api._note_limit(types.SimpleNamespace(status_code=200, headers={'X-MBX-USED-WEIGHT-1M': str(used)}), minute), api.used)[1]
        self.assertEqual(seen(1900, 100), (100, 1900))
        self.assertEqual(seen(1880, 100), (100, 1900))            # answers arrive out of order
        self.assertEqual(seen(5, 100), (100, 5))                  # Binance is already in its next minute: the counter started again
        self.assertEqual(seen(40, 101), (101, 40))
        self.assertEqual(seen(2300, 100), (101, 40))              # late answer of the old minute does not block the new one
        api._note_limit(types.SimpleNamespace(status_code=200, headers=None), 101); self.assertEqual(api.used, (101, 40))

    def test_only_one_request_goes_into_a_ban(self):
        api = snr_bot.Binance({'testnet': False, 'api_key': 'k', 'api_secret': 's'}); api.cool_until = time.monotonic() + 0.05; sent = []; lock = threading.Lock(); turn = [0]
        def jitter():
            with lock: turn[0] += 1; return (turn[0] - 1) * 0.03
        class Session:
            def request(self, *a, **k): sent.append(1); return types.SimpleNamespace(status_code=418, headers={'Retry-After': '3000'}, json=lambda: {}, text='')
        def work():
            api._local.s = Session()
            try: api.get('/fapi/v1/klines')
            except RuntimeError: pass
        orig = snr_bot.random.random
        try:
            snr_bot.random.random = jitter; th = [threading.Thread(target=work) for _ in range(6)]
            for x in th: x.start()
            for x in th: x.join()
            self.assertEqual(len(sent), 1)                        # the threads that slept look again before they send
        finally: snr_bot.random.random = orig

    def test_cached_coin_list_does_not_wait_for_the_market_check(self):
        hb = 1_700_611_200; b = object.__new__(snr_bot.Bot); b.api = None; b.st = {}; busy, go = threading.Event(), threading.Event()
        b.liq = {'day': hb // 86400, 'syms': [f'C{i}USDT' for i in range(35)]}
        def slow(*a, **k): busy.set(); go.wait(5); return []
        orig, orig_n = snr_bot.closed_klines, snr_bot.notify; got = []
        try:
            snr_bot.closed_klines = slow; snr_bot.notify = lambda *a, **k: True; b.cfg = {}
            t = threading.Thread(target=b.market_state, args=(hb + 20, hb)); t.start(); busy.wait(5)
            r = threading.Thread(target=lambda: got.append(len(b.liquid_coins(hb + 20)))); r.start(); r.join(2)
            self.assertEqual(got, [35])
        finally: go.set(); t.join(); r.join(); snr_bot.closed_klines, snr_bot.notify = orig, orig_n

    def test_pause_survives_a_restart_when_the_website_cannot_be_read(self):
        def start(st, key='k'):
            b = object.__new__(snr_bot.Bot); b.cfg = {**snr_bot.DEFAULT_CONFIG, 'report_url': 'u', 'report_key': key, 'risk_percent': 0.3}
            b.base = {k: b.cfg.get(k) for k in b.REMOTE}; b.st = {'positions': {}, **st}; b.paused = False; b.load_symbols = lambda: None; b.control(quiet=True); return b
        orig = snr_bot.fetch_control, snr_bot.save_state, snr_bot.notify; answer = [None]
        try:
            snr_bot.fetch_control = lambda cfg, applied: answer[0]; snr_bot.save_state = lambda st: None; snr_bot.notify = lambda *a, **k: True
            self.assertTrue(start({}).paused)                                                 # nothing known yet: no new positions until the website answers
            b = start({'ctl': {'set': {'risk_percent': 3}, 'paused': True}}); self.assertEqual((b.paused, b.cfg['risk_percent']), (True, 3))
            b = start({'ctl': {'set': {'risk_percent': 3}, 'paused': False}}); self.assertEqual((b.paused, b.cfg['risk_percent']), (False, 3))
            self.assertFalse(start({}, key='').paused)                                        # a bot without the website
            b = start({}); answer[0] = {'set': {'risk_percent': 2}, 'paused': False}; b.control()
            self.assertEqual((b.paused, b.cfg['risk_percent'], b.st['ctl']), (False, 2, {'set': {'risk_percent': 2}, 'paused': False}))
            answer[0] = {'set': {}, 'paused': True}; b.control(); answer[0] = None; b.control()
            self.assertEqual((b.paused, b.st['ctl']['paused'], b.cfg['risk_percent']), (True, True, 0.3))     # website gone later: the last answer stays
        finally: snr_bot.fetch_control, snr_bot.save_state, snr_bot.notify = orig

    def test_due_sell_hourly_buy_every_quarter_and_no_chasing_after_restart(self):
        b = object.__new__(snr_bot.Bot); hb = 1_700_611_200
        names = lambda now: [j[0] for j in b.due(now)[3]]
        b.st = {'last_x1': hb - 3600, 'last_q': hb - 900}
        self.assertEqual(names(hb + 10), [])                      # candle just closed: wait 20 s
        self.assertEqual(names(hb + 21), ['P12S', 'SQZ-A'])
        self.assertEqual(names(hb + 60), [])                      # each candle once
        self.assertEqual(names(hb + 900 + 25), ['SQZ-A'])
        self.assertEqual(names(hb + 1800 + 500), [])              # 8 minutes after :30: too late for BUY
        self.assertEqual(names(hb + 2700 + 30), ['SQZ-A'])
        b.st = {'last_x1': hb - 7200}                             # update / restart 40 minutes after the full hour
        self.assertEqual(names(hb + 2400), [])
        b.st = {'last_x1': hb - 7200, 'last_q': 0}
        self.assertEqual(names(hb + 300), ['P12S', 'SQZ-A'])
        b.st = {'last_x1': hb - 7200, 'last_q': hb}
        self.assertEqual(names(hb + 590), ['P12S'])               # P12S: up to 10 minutes late, as long as the BTC reading is fresh
        b.st = {'last_x1': hb - 7200, 'last_q': hb}
        self.assertEqual(names(hb + 1000), ['SQZ-A'])
        b.st = {'last_x1': hb}                                    # state of the hourly version: the BUY of this full hour was already scanned
        self.assertEqual(names(hb + 60), []); self.assertEqual(names(hb + 925), ['SQZ-A'])

    def test_nap_wakes_up_20_seconds_after_the_close_on_the_binance_clock(self):
        b = object.__new__(snr_bot.Bot); b.api = types.SimpleNamespace(offset=0); q = 1_700_611_200; orig = snr_bot.time.time
        try:
            for local, offset, want in ((q + 5, 0, 15), (q + 19.5, 0, 1), (q + 20, 0, 30), (q + 890, 0, 30), (q + 900, 0, 20), (q + 20, -3000, 3), (q + 12, 4000, 4)):
                snr_bot.time.time = lambda: local
                b.api.offset = offset
                self.assertAlmostEqual(b.nap(), want, places=3, msg=str((local - q, offset)))
        finally: snr_bot.time.time = orig

    def test_ratio_is_no_slot_rule_any_more(self):
        b = self._mk_open(); b.positions = lambda: {}
        b.st['positions'] = {'O1USDT': {'strat': 'xs', 'side': 'SELL', 'confirm': {'ls': 1.2}}}      # opened by 2026.12.25.1, which stored the ratio of all accounts
        got = self._open(b, [(x, 'SELL', 105.0, 100.0, 101.0, 'xs', {'big': 2.6}) for x in ('AUSDT', 'BUSDT', 'CUSDT')])
        self.assertEqual(got, ['AUSDT', 'BUSDT'])                 # only the three SELL slots count
        self.assertIn('Trader besar L/S 2.60✓', self.texts[0])   # the reason of the entry goes to the journal and Telegram
        b.st['positions'] = {}
        got = self._open(b, [(f'B{i}USDT', 'BUY', 95.0, 100.0, 99.0, 'xb', {'ls': 0.4}) for i in range(3)])
        self.assertEqual(len(got), 3)

    def _mk_open(self):
        b = object.__new__(snr_bot.Bot); b.paused = False; b.st = {'positions': {}}
        b.cfg = {**snr_bot.DEFAULT_CONFIG, 'dry_run': False, 'api_key': 'x', 'stop_balance_usdt': 0, 'equity_stop_pct': 0}
        b.balance = lambda: 500.0; b.st.setdefault('pending_limits', {}); return b

    @staticmethod
    def _open(b, sigs):
        opened = []
        V20261214UpgradeTest.texts = texts = []
        b.open_pos = lambda sym, *a, **k: (opened.append(sym), texts.append(str(a) + str(k)), (True, None))[2]
        orig = (snr_bot.confirm_snapshot, snr_bot.shadow_write, snr_bot.confirm_shadow_enrich)
        snr_bot.confirm_snapshot = lambda *a, **k: {'top': 1.5, 'top_ok': True, 'score': 1, 'max': 2, 'text': 'ok'}
        snr_bot.shadow_write = lambda *a, **k: None; snr_bot.confirm_shadow_enrich = lambda *a, **k: None
        try: b.open_signals(sigs)
        finally: snr_bot.confirm_snapshot, snr_bot.shadow_write, snr_bot.confirm_shadow_enrich = orig
        return opened

    def test_account_ratio_rejects_stale_and_errors(self):
        class R:
            def __init__(s, rows, status=200): s.rows, s.status_code = rows, status
            def raise_for_status(s):
                if s.status_code != 200: raise ValueError(s.status_code)
            def json(s): return s.rows
        ms = 1_700_611_200_000; orig, sl = snr_bot.requests.get, snr_bot.time.sleep
        try:
            snr_bot.time.sleep = lambda x: None
            snr_bot.requests.get = lambda url, params=None, timeout=0: R([{'timestamp': ms - 300_000, 'longShortRatio': '1.50'}, {'timestamp': ms, 'longShortRatio': '1.62'}, {'timestamp': ms + 300_000, 'longShortRatio': '9'}])
            self.assertAlmostEqual(snr_bot.account_ratio('SOLUSDT', ms), 1.62)      # newest row at or before the signal, never later
            paths = []; row = R([{'timestamp': ms, 'longShortRatio': '2.71'}])
            snr_bot.requests.get = lambda url, params=None, timeout=0: (paths.append((url.split('/')[-1], params['symbol'], params['period'], params['endTime'])), row)[1]
            self.assertEqual((snr_bot.account_ratio('SOLUSDT', ms, top=True), snr_bot.account_ratio('SOLUSDT', ms)), (2.71, 2.71))
            self.assertEqual(paths, [(x, 'SOLUSDT', '5m', ms) for x in ('topLongShortAccountRatio', 'globalLongShortAccountRatio')])      # big accounts (not their positions) / all accounts
            snr_bot.requests.get = lambda url, params=None, timeout=0: R([{'timestamp': ms, 'longShortRatio': '3.1'}, {'timestamp': ms - 300_000, 'longShortRatio': '2.1'}])
            self.assertEqual(snr_bot.account_ratio('SOLUSDT', ms, top=True), 3.1)      # newest by time, whatever the order of the rows
            for age, want in ((3_600_000, 1.5), (3_600_001, None), (2 * 3_600_000, None)):      # exactly one hour old still counts
                snr_bot.requests.get = lambda url, params=None, timeout=0, a=age: R([{'timestamp': ms - a, 'longShortRatio': '1.5'}])
                self.assertEqual(snr_bot.account_ratio('SOLUSDT', ms), want)
            for bad in ('0', '-1', 'NaN', 'Infinity', ''):
                snr_bot.requests.get = lambda url, params=None, timeout=0, v=bad: R([{'timestamp': ms, 'longShortRatio': v}])
                self.assertIsNone(snr_bot.account_ratio('SOLUSDT', ms, top=True), bad)
            for status, calls in ((429, 1), (418, 1), (500, 2)):                       # Binance asks for a pause: no second call
                n = []; snr_bot.requests.get = lambda url, params=None, timeout=0, c=status: (n.append(1), R([], c))[1]
                self.assertIsNone(snr_bot.account_ratio('SOLUSDT', ms)); self.assertEqual(len(n), calls)
            snr_bot.requests.get = lambda url, params=None, timeout=0: R([])
            self.assertIsNone(snr_bot.account_ratio('SOLUSDT', ms))
            def boom(*a, **k): raise ValueError('x')
            snr_bot.requests.get = boom
            self.assertIsNone(snr_bot.account_ratio('SOLUSDT', ms))
        finally: snr_bot.requests.get, snr_bot.time.sleep = orig, sl

    def test_btc_h1_ema_shield_gates_sell_fail_closed_and_caches(self):
        hb = 1_700_611_200
        start_s = hb - 80 * 3600
        # Rising BTC -> close > ema20 and close > ema50
        rising = [[start_s + i * 3600, 100.0 + i, 101.0 + i, 99.0 + i, 100.5 + i, 1e6, 5e5] for i in range(80)]
        b = object.__new__(snr_bot.Bot)
        b.cfg = {'xs_enabled': True, 'max_xs_positions': 8}
        b.st = {'xs_cd': {}}
        b.api = None
        b.btc_24h = lambda now_s: 0.0
        b.liq = {'day': (hb + 20) // 86400, 'syms': ['SOLUSDT'], 'd1_dn': {'SOLUSDT': True}, 'vol30': {'SOLUSDT': 50_000_000.0}, 'iv_map': {}}
        b.liquid_coins = lambda now_s: ['SOLUSDT']
        calls = []
        orig_ck = snr_bot.closed_klines
        try:
            def fake_ck(api, sym, iv, lim, now_s):
                calls.append((sym, iv, lim))
                return rising if sym == 'BTCUSDT' else []
            snr_bot.closed_klines = fake_ck
            # BTC H1 > EMA50 -> SELL blocked BEFORE coin scan, and btc_h1_ema caches for the same h1_close_ts
            self.assertEqual(b.scan_x1s(hb + 20, hb), [])
            self.assertEqual(b.scan_x1s(hb + 25, hb), [])
            self.assertEqual(calls, [('BTCUSDT', '1h', snr_bot.BTC_H1_EMA_LIMIT)])
            cl, e20, e50 = b.btc_h1_ema(hb + 25, hb)
            self.assertGreater(cl, e20)
            self.assertGreater(cl, e50)

            # Fail-closed if BTCUSDT klines unavailable on a new hour
            snr_bot.closed_klines = lambda api, sym, iv, lim, now_s: []
            self.assertIsNone(b.btc_h1_ema(hb + 3620, hb + 3600))
            self.assertEqual(b.scan_x1s(hb + 3620, hb + 3600), [])
        finally:
            snr_bot.closed_klines = orig_ck

    def test_shadow_write_logs_spot_perp_div_4h(self):
        import tempfile
        orig = snr_bot.SHADOW_FILE
        with tempfile.TemporaryDirectory() as td:
            snr_bot.SHADOW_FILE = os.path.join(td, 'confirm_shadow.csv')
            try:
                snr_bot.shadow_write(1_700_000_000_000, 'SOLUSDT', 'SELL', 'xs', 'enter',
                                     {'top': 1.25, 'd2': -0.01, 'oi24': 0.02, 'top_ok': True, 'score': 2, 'max': 2, 'w': 1.0, 'spot_div': -0.0025})
                with open(snr_bot.SHADOW_FILE, 'r', encoding='utf-8') as f:
                    lines = [ln.strip() for ln in f.readlines()]
                self.assertIn(',spot_perp_div_4h,spot_perp_div_1h,sig_px,sl_px,tp_px,entry_slip_bps,fill_delay_s', lines[0])
                self.assertIn(',-0.00250,', lines[1])
            finally:
                snr_bot.SHADOW_FILE = orig


class ExecutionSafety20261218Test(unittest.TestCase):
    def _make_bot(self, api):
        b = object.__new__(snr_bot.Bot)
        b.api = api
        b.cfg = {**snr_bot.DEFAULT_CONFIG, 'dry_run': False, 'api_key': 'k', 'api_secret': 's', 'report_url': '', 'report_key': ''}
        b.st = {'positions': {}}
        b.filters = {'SOLUSDT': {'step': 0.1, 'tick': 0.01, 'minQty': 0.1, 'maxQty': 10000.0, 'minNotional': 5.0}}
        b.risk_usdt = lambda: 10.0
        return b

    def test_signed_post_never_retries_on_timeout(self):
        b_api = snr_bot.Binance({'testnet': True, 'api_key': 'k', 'api_secret': 's'})
        attempts = []
        class FakeSess:
            def request(self, method, url, params=None, timeout=20):
                attempts.append((method, url))
                raise snr_bot.requests.Timeout('read timed out')
        b_api._local.s = FakeSess()
        with self.assertRaises(RuntimeError):
            b_api.post('/fapi/v1/order', {'symbol': 'SOLUSDT'})
        self.assertEqual(len(attempts), 1)

    def test_open_pos_aborts_if_all_leverage_calls_fail(self):
        calls = []
        class FailLevApi:
            def post(self, path, params=None):
                calls.append((path, params))
                if path == '/fapi/v1/leverage':
                    raise RuntimeError('leverage denied')
                return {}
        b = self._make_bot(FailLevApi())
        ok = b.open_pos('SOLUSDT', 'SELL', 105.0, 100.0, 'xs')
        self.assertFalse(ok)
        self.assertFalse(any(p == '/fapi/v1/order' for p, _ in calls))

    def test_open_pos_recovers_filled_position_after_post_timeout(self):
        calls = []
        class RecoverApi:
            def post(self, path, params=None):
                calls.append(('POST', path, params))
                if path == '/fapi/v1/order':
                    raise RuntimeError('Binance POST /fapi/v1/order: -1007 unknown')
                if path == '/fapi/v1/algoOrder':
                    return {'algoId': 99}
                return {}
            def get(self, path, params=None, signed=False):
                calls.append(('GET', path, params))
                if path == '/fapi/v2/positionRisk':
                    return [{'symbol': 'SOLUSDT', 'positionAmt': '-2.0', 'entryPrice': '100.0'}]
                return {}
        b = self._make_bot(RecoverApi())
        orig_save, orig_rep = snr_bot.save_state, snr_bot.report
        snr_bot.save_state = lambda st: None
        snr_bot.report = lambda cfg, payload: None
        try:
            ok = b.open_pos('SOLUSDT', 'SELL', 105.0, 100.0, 'xs')
            self.assertTrue(ok)
            self.assertIn('SOLUSDT', b.st['positions'])
            algo_types = [p['type'] for m, path, p in calls if m == 'POST' and path == '/fapi/v1/algoOrder']
            self.assertEqual(algo_types, ['STOP_MARKET', 'TAKE_PROFIT_MARKET'])
        finally:
            snr_bot.save_state, snr_bot.report = orig_save, orig_rep

    def test_order_whose_answer_got_lost_keeps_its_slot_and_gets_its_stop(self):
        net = {'post': 'Binance POST /fapi/v1/order: koneksi gagal (ReadTimeout)', 'get': 'koneksi gagal (ConnectionError)', 'order': None}; did = []; now = [1_000_000.0]
        class Api:
            offset = 0
            def post(self, path, params=None):
                if path == '/fapi/v1/order':
                    did.append(params['symbol'])
                    if net['post']: raise RuntimeError(net['post'])
                    return {'orderId': len(did), 'avgPrice': '100.0', 'executedQty': params['quantity']}
                if path == '/fapi/v1/algoOrder': did.append(params['type']); return {'algoId': 5}
                return {}
            def get(self, path, params=None, signed=False):
                if net['get']: raise RuntimeError(net['get'])
                if path == '/fapi/v1/order': return net['order']
                return []
        names = ('save_state', 'report', 'notify', 'confirm_shadow_enrich', 'shadow_write', 'confirm_snapshot'); orig = [getattr(snr_bot, n) for n in names]; clock = snr_bot.time.time
        told = []; f = {'step': 0.1, 'tick': 0.01, 'minQty': 0.1, 'maxQty': 10000.0, 'minNotional': 5.0}
        sell = lambda *n: [(f'S{i}USDT', 'SELL', 105.0, 100.0, 101.0, 'xs', {'big': 2.5}) for i in n]
        def fresh(live=None):
            b = self._make_bot(Api()); b.paused = False; b.guard_at = 9e9; b.balance = lambda: 1000.0; b.positions = lambda: live or {}
            b.cfg.update({'stop_balance_usdt': 0, 'equity_stop_pct': 0, 'risk_mode': 'percent', 'risk_percent': 1.0}); b.filters = {f'S{i}USDT': f for i in range(9)}; did.clear(); told.clear(); return b
        try:
            snr_bot.save_state = lambda st: json.dumps(st); snr_bot.report = lambda cfg, p: told.append(p['event']) or True; snr_bot.notify = lambda *a, **k: True
            snr_bot.confirm_shadow_enrich = snr_bot.shadow_write = lambda *a, **k: None; snr_bot.time.time = lambda: now[0]
            snr_bot.confirm_snapshot = lambda *a, **k: {'top': 1.5, 'top_ok': True, 'score': 1, 'max': 2, 'text': 'ok'}
            b = fresh(); b.open_signals(sell(0, 1, 2, 3)); self.assertEqual((did, list(b.st['lost']), b.st['positions']), (['S0USDT'], ['S0USDT'], {}))      # no other orders until it is clear
            b.find_lost(); self.assertIn('S0USDT', b.st['lost'])                                                                                             # still no connection: asked again later
            net['post'] = None; did.clear(); b.open_signals(sell(0, 1, 2, 3)); self.assertEqual([x for x in did if x[0] == 'S' and x != 'STOP_MARKET'], ['S1USDT', 'S2USDT'])      # it holds one of the three slots
            net.update(get=None, order={'orderId': 77, 'avgPrice': '100.0', 'executedQty': '2.0', 'status': 'FILLED'}); did.clear(); told.clear(); b.find_lost()
            self.assertEqual((did, told, b.st['lost'], b.st['positions']['S0USDT']['sl'], b.st['positions']['S0USDT']['strat']), (['STOP_MARKET', 'TAKE_PROFIT_MARKET'], ['open'], {}, 105.0, 'xs'))
            net.update(post='Binance POST /fapi/v1/order: koneksi gagal (ReadTimeout)', get='down'); b = fresh(); b.open_signals(sell(4)); net.update(post=None, get=None); b.positions = lambda: {'S4USDT': -2.0}; shut = []
            b.close_now = lambda sym, qty, side: shut.append((sym, qty, side)) or True; b.ob_cancel_all = lambda why: None; nap, snr_bot.time.sleep = snr_bot.time.sleep, lambda x: None
            try: b.close_all()
            finally: snr_bot.time.sleep = nap
            self.assertEqual(shut, [('S4USDT', 2.0, 'SELL')])                                                                                                # the emergency button closes it too
            net.update(post='Binance POST /fapi/v1/order: -1007 Timeout waiting for response', get='Binance GET /fapi/v1/order: -2013 Order does not exist.'); b = fresh(); b.open_signals(sell(0)); did.clear()
            b.find_lost(); self.assertIn('S0USDT', b.st['lost'])                                                                                             # too early: the order could still arrive
            now[0] += 31; b.find_lost(); self.assertEqual((b.st['lost'], b.st['positions'], did), ({}, {}, []))
            net['post'] = 'Binance POST /fapi/v1/order: -4164 Order notional too small'; b = fresh(); b.open_signals(sell(0, 1, 2)); self.assertEqual((did, b.st['lost']), (['S0USDT', 'S1USDT', 'S2USDT'], {}))      # refused for sure: the next coin may go
        finally:
            snr_bot.time.time = clock
            for n, g in zip(names, orig): setattr(snr_bot, n, g)

    def test_sync_takes_over_a_buy_as_sqza_and_a_sell_as_p12s(self):
        saved = {}; sent = []
        class Api:
            def __init__(self, cfg): pass
            def sync_time(self): pass
            def get(self, path, params=None, signed=False):
                if 'positionRisk' in path: return [{'symbol': 'AAAUSDT', 'positionAmt': '3', 'entryPrice': '100'}, {'symbol': 'BBBUSDT', 'positionAmt': '-3', 'entryPrice': '100'}]
                if path == '/fapi/v1/openAlgoOrders': return [{'symbol': x, 'orderType': t, 'triggerPrice': '90' if (x[0] == 'A') == (t == 'STOP_MARKET') else '110', 'algoId': 1} for x in ('AAAUSDT', 'BBBUSDT') for t in ('STOP_MARKET', 'TAKE_PROFIT_MARKET')]
                if path == '/fapi/v1/userTrades': return [{'id': 1, 'orderId': 9, 'time': params['startTime'], 'qty': '3', 'price': '100', 'side': 'BUY' if params['symbol'][0] == 'A' else 'SELL'}]
                return []
        names = ('Binance', 'load_config', 'load_state', 'save_state', 'setup_log', 'report'); orig = [getattr(snr_bot, n) for n in names]
        try:
            snr_bot.Binance = Api; snr_bot.load_config = lambda: {}; snr_bot.load_state = lambda: {}; snr_bot.save_state = lambda st: saved.update(st); snr_bot.setup_log = lambda: None
            snr_bot.report = lambda cfg, p: sent.append((p['symbol'], p['strategy'])) or True
            with contextlib.redirect_stdout(io.StringIO()): snr_bot.sync_command([])
            self.assertEqual({k: v['strat'] for k, v in saved['positions'].items()}, {'AAAUSDT': 'xb', 'BBBUSDT': 'xs'}); self.assertEqual(sent, [('AAAUSDT', 'xb'), ('BBBUSDT', 'xs')])
        finally:
            for n, g in zip(names, orig): setattr(snr_bot, n, g)

    def test_position_that_cannot_be_protected_nor_closed_stays_known_and_gets_its_stop(self):
        down = [True]; algo = []
        class Api:
            offset = 0
            def post(self, path, params=None):
                if path == '/fapi/v1/order' and params.get('reduceOnly') != 'true': return {'orderId': 1, 'avgPrice': '100.0', 'executedQty': '2.0'}
                if path in ('/fapi/v1/order', '/fapi/v1/algoOrder') and down[0]: raise RuntimeError('batas request')
                if path == '/fapi/v1/algoOrder': algo.append((params['type'], params['triggerPrice'])); return {'algoId': len(algo)}
                return {}
            def get(self, path, params=None, signed=False):
                if 'positionRisk' in path: return [{'symbol': 'SOLUSDT', 'positionAmt': '-2.0'}]
                if 'ticker/price' in path: return {'price': '100.0'}
                return []
            def delete(self, path, params=None): return {}
        b = self._make_bot(Api()); b.guard_at = 9e9; orig = snr_bot.save_state, snr_bot.report, snr_bot.notify
        def disk(st): raise PermissionError(13, 'Access is denied')
        snr_bot.save_state = disk; snr_bot.report = lambda *a, **k: None; snr_bot.notify = lambda *a, **k: None
        try:
            self.assertTrue(b.open_pos('SOLUSDT', 'SELL', 105.0, 100.0, 'xs'))                # a locked state file does not turn a filled order into 'gagal' either
            self.assertEqual((b.st['positions']['SOLUSDT']['sl'], b.guard_at), (105.0, 0))
            snr_bot.save_state = lambda st: None; down[0] = False; b.cfg['api_key'] = 'k'; b.check_unprotected_positions()
            self.assertEqual([x[0] for x in algo], ['STOP_MARKET', 'TAKE_PROFIT_MARKET'])
        finally: snr_bot.save_state, snr_bot.report, snr_bot.notify = orig

    def test_rescue_runs_again_on_the_next_round_and_never_claims_a_close_that_failed(self):
        x = {'price': 100.0, 'sl': None, 'close': True}; did = []; told = []
        class Api:
            offset = 0
            def post(self, path, params=None):
                if path == '/fapi/v1/algoOrder':
                    if params['type'] == 'STOP_MARKET' and x['sl']: raise RuntimeError(x['sl'])
                    did.append(params['type']); return {'algoId': 5}
                if not x['close']: raise RuntimeError('down')
                did.append('close'); return {}
            def get(self, path, params=None, signed=False):
                if 'positionRisk' in path: return [{'symbol': 'SOLUSDT', 'positionAmt': '-2.0'}]
                if 'ticker/price' in path:
                    if x['price'] is None: raise RuntimeError('timeout')
                    return {'price': str(x['price'])}
                return []
        b = self._make_bot(Api()); b.st['positions'] = {'SOLUSDT': {'side': 'SELL', 'sl': 105.0, 'tp': 90.0}}; orig = snr_bot.save_state, snr_bot.notify
        snr_bot.save_state = lambda st: None; snr_bot.notify = lambda cfg, text, level='info': told.append(text) or True
        def check(**k): x.update(k); did.clear(); told.clear(); b._alarms = {}; b.guard_at = 77; b.check_unprotected_positions(); return did, b.guard_at
        try:
            did_, at = check(sl='-1003 Too many requests'); self.assertEqual((did_, at), (['TAKE_PROFIT_MARKET'], 0))      # tried again after 30 seconds, not after 5 minutes
            b.check_unprotected_positions(); self.assertEqual(sum('gagal dipasang ulang' in t for t in told), 1)            # one message in 5 minutes
            self.assertEqual(check(sl=None), (['STOP_MARKET', 'TAKE_PROFIT_MARKET'], 77))
            self.assertEqual(check(price=106.0), (['close'], 77)); self.assertTrue(any('ditutup market' in t for t in told))
            self.assertEqual(check(close=False), ([], 0)); self.assertFalse(any('ditutup market' in t for t in told)); self.assertIn('GAGAL menutup posisi', told[0])
            self.assertEqual(check(price=None, close=True, sl='-2021 Order would immediately trigger.'), (['close'], 77))   # price already past the SL: out at market
            self.assertEqual(check(price=89.0, sl=None, close=False), (['STOP_MARKET'], 0)); self.assertFalse(any('ditutup market' in t for t in told))
            b.api.get = lambda *a, **k: (_ for _ in ()).throw(RuntimeError('down')); self.assertEqual(check(), ([], 0))
        finally: snr_bot.save_state, snr_bot.notify = orig

    def test_fill_beyond_the_stop_is_closed_or_stays_known(self):
        shut = [False]
        class Api:
            def post(self, path, params=None):
                if path == '/fapi/v1/order' and params.get('reduceOnly') != 'true': return {'orderId': 1, 'avgPrice': '106.0', 'executedQty': '2.0'}
                if path in ('/fapi/v1/order', '/fapi/v1/algoOrder') and not shut[0]: raise RuntimeError('down')
                return {}
            def delete(self, path, params=None): return {}
        orig = snr_bot.save_state, snr_bot.report, snr_bot.notify
        snr_bot.save_state = lambda st: None; snr_bot.report = lambda *a, **k: True; snr_bot.notify = lambda *a, **k: True
        try:
            b = self._make_bot(Api()); b.guard_at = 9e9; self.assertTrue(b.open_pos('SOLUSDT', 'SELL', 105.0, 100.0, 'xs'))
            p = b.st['positions']['SOLUSDT']; self.assertEqual((p['sl'], round(p['tp'], 6), p['sl_id'], b.guard_at), (105.0, 90.0, None, 0))
            shut[0] = True; b = self._make_bot(Api()); self.assertFalse(b.open_pos('SOLUSDT', 'SELL', 105.0, 100.0, 'xs')); self.assertEqual(b.st['positions'], {})
        finally: snr_bot.save_state, snr_bot.report, snr_bot.notify = orig

    def test_no_new_orders_after_a_position_without_stop(self):
        did = []; b = self._make_bot(None); b.paused = False; b.guard_at = 9e9; b.positions = lambda: {}; b.balance = lambda: 1000.0
        def open_pos(sym, side, sl, close, strat, w, **k):
            did.append(sym); b.st['positions'][sym] = {'side': side, 'strat': strat, 'sl_id': None if sym == 'SOLUSDT' else 7}; return True, {'event': 'open', 'symbol': sym}
        b.open_pos = open_pos; b.check_unprotected_positions = lambda: did.append('rescue')
        names = ('save_state', 'report', 'notify', 'confirm_shadow_enrich', 'shadow_write'); orig = [getattr(snr_bot, n) for n in names]
        try:
            snr_bot.save_state = lambda st: None; snr_bot.report = lambda cfg, p: did.append('report'); snr_bot.notify = lambda *a, **k: True
            snr_bot.confirm_shadow_enrich = snr_bot.shadow_write = lambda *a, **k: None
            b.open_signals([(x, 'BUY', 95.0, 100.0, 99.0, 'xb', {}) for x in ('XRPUSDT', 'SOLUSDT', 'ADAUSDT')])
            self.assertEqual(did, ['XRPUSDT', 'SOLUSDT', 'rescue', 'report', 'report'])       # the rescue comes before the reports, ADA is skipped
        finally:
            for n, f in zip(names, orig): setattr(snr_bot, n, f)

    def test_open_pos_closes_before_deleting_algos_when_tp_fails(self):
        events = []
        class FailTpApi:
            def post(self, path, params=None):
                if path == '/fapi/v1/order' and params.get('reduceOnly') == 'true':
                    events.append('close_now')
                    return {'orderId': 2}
                if path == '/fapi/v1/order':
                    return {'orderId': 1, 'avgPrice': '100.0', 'executedQty': '2.0'}
                if path == '/fapi/v1/algoOrder':
                    if params.get('type') == 'TAKE_PROFIT_MARKET':
                        raise RuntimeError('TP rejected')
                    return {'algoId': 77}
                return {}
            def delete(self, path, params=None):
                if path == '/fapi/v1/algoOpenOrders':
                    events.append('delete_algos')
                return {}
        b = self._make_bot(FailTpApi())
        orig_notify = snr_bot.notify
        snr_bot.notify = lambda *a, **k: None
        try:
            ok = b.open_pos('SOLUSDT', 'SELL', 105.0, 100.0, 'xs')
            self.assertFalse(ok)
            self.assertEqual(events, ['close_now', 'delete_algos'])
        finally:
            snr_bot.notify = orig_notify

    def test_load_state_raises_on_corrupt_json_instead_of_wiping(self):
        import tempfile
        orig = snr_bot.STATE_FILE
        with tempfile.TemporaryDirectory() as td:
            snr_bot.STATE_FILE = os.path.join(td, 'bad_state.json')
            with open(snr_bot.STATE_FILE, 'w', encoding='utf-8') as f:
                f.write('{corrupt json')
            try:
                with self.assertRaises(ValueError):
                    snr_bot.load_state()
            finally:
                snr_bot.STATE_FILE = orig

    def test_risk_usdt_mode_respects_owner_configured_amount(self):
        b = object.__new__(snr_bot.Bot)
        b.cfg = {**snr_bot.DEFAULT_CONFIG, 'risk_mode': 'usdt', 'risk_usdt': 15.0, 'dry_run': False, 'api_key': 'k'}
        b.balance = lambda: 200.0
        self.assertAlmostEqual(b.risk_usdt(), 15.0, places=6)
        b.cfg['risk_usdt'] = 1.5
        self.assertAlmostEqual(b.risk_usdt(), 1.5, places=6)

    def test_equity_stop_pct_blocks_new_entries_at_20pct_drawdown(self):
        b = self._make_bot(api=None)
        b.cfg['dry_run'] = False
        b.cfg['equity_stop_pct'] = 20.0
        b.cfg['stop_balance_usdt'] = 0
        b.cfg['xs_enabled'] = True
        b.cfg['max_xs_positions'] = 8
        b.cfg['gross_r_max'] = 12
        b.st['peak_balance'] = 500.0
        b.positions = lambda: {}
        b.balance = lambda: 390.0  # -22% drawdown -> below $400 floor
        opened = []
        b.open_pos = lambda *a, **k: (opened.append(a), True)[1]
        alerts = []
        orig_notify, orig_save = snr_bot.notify, snr_bot.save_state
        snr_bot.notify = lambda cfg, msg, level='info': alerts.append((level, msg))
        snr_bot.save_state = lambda st: None
        try:
            b.open_signals([('SOLUSDT', 'SELL', 105.0, 100.0, 101.0, 'xs', {})])
            self.assertEqual(opened, [])
            self.assertEqual(b.st.get('eq_brake_sent'), 1)
            self.assertEqual(len(alerts), 1)
            self.assertIn('Rem drawdown 20%', alerts[0][1])
        finally:
            snr_bot.notify, snr_bot.save_state = orig_notify, orig_save

    def test_binance_req_sanitizes_connection_error_without_leaking_signature(self):
        b = snr_bot.Binance({'testnet': True, 'api_key': 'key', 'api_secret': 'super_secret'})
        class FakeSession:
            headers = {}
            def request(self, *a, **k):
                raise snr_bot.requests.ConnectionError('HTTPSConnectionPool: signature=deadbeef123456')
        b._local.s = FakeSession()
        with self.assertRaises(RuntimeError) as ctx:
            b.post('/fapi/v1/order', {'symbol': 'SOLUSDT'})
        self.assertNotIn('deadbeef', str(ctx.exception))
        self.assertIn('ConnectionError', str(ctx.exception))

    def test_ob_brake_fails_closed_when_balance_unreadable(self):
        b = self._make_bot(api=None)
        b.paused = False
        b.cfg['dry_run'] = False
        b.cfg['stop_balance_usdt'] = 100.0
        b.ob_bal_at = 0
        def boom(): raise RuntimeError('api down')
        b.balance = boom
        self.assertEqual(b.ob_brake(), 'saldo tidak terbaca')

    def test_e2_leverage_respects_mmr_buffer(self):
        calls = []
        class Api:
            def post(self, path, params=None):
                calls.append((path, params))
                return {}
        b = self._make_bot(api=Api())
        b._brackets = {'SOLUSDT': [{'notionalCap': 50000, 'maintMarginRatio': 0.025, 'initialLeverage': 20}]}
        # At sl=2.5% and mmr=2.5%: 1 / (2*0.025 + 0.025 + 0.005) = 12.5 -> 12x (NOT 20x!)
        self.assertTrue(b.prep_symbol_margin_lev('SOLUSDT', 0.025, notional=100.0))
        lev_call = next(p for path, p in calls if path == '/fapi/v1/leverage')
        self.assertEqual(lev_call['leverage'], 12)

    def test_e6_load_symbols_skips_index_and_expiring_contracts(self):
        import time
        now_ms = int(time.time() * 1000)
        filt = [
            {'filterType': 'PRICE_FILTER', 'tickSize': '0.01'},
            {'filterType': 'LOT_SIZE', 'stepSize': '0.1', 'minQty': '0.1', 'maxQty': '1000'},
            {'filterType': 'MIN_NOTIONAL', 'notional': '5'},
        ]
        class Api:
            def get(self, path, params=None, signed=False):
                return {'symbols': [
                    {'symbol': 'SOLUSDT', 'contractType': 'PERPETUAL', 'quoteAsset': 'USDT', 'status': 'TRADING', 'underlyingType': 'COIN', 'deliveryDate': 0, 'filters': filt},
                    {'symbol': 'ALLUSDT', 'contractType': 'PERPETUAL', 'quoteAsset': 'USDT', 'status': 'TRADING', 'underlyingType': 'INDEX', 'deliveryDate': 0, 'filters': filt},
                    {'symbol': 'OLDUSDT', 'contractType': 'PERPETUAL', 'quoteAsset': 'USDT', 'status': 'TRADING', 'underlyingType': 'COIN', 'deliveryDate': now_ms + 2 * 86_400_000, 'filters': filt},
                ]}
        b = self._make_bot(api=Api())
        b.liq = {'syms': []}
        b.load_symbols()
        self.assertEqual(b.all_coins, ['SOLUSDT'])

    def test_e1_dual_funding_backoff_recovers_late_settlement_row(self):
        h1_ms = 1_700_006_400_000  # divisible by 8h
        calls = {'fr': 0}
        def fake_get(path, params):
            if path == '/fapi/v1/fundingRate':
                calls['fr'] += 1
                if calls['fr'] < 3:
                    return [{'fundingTime': h1_ms - 8 * 3_600_000, 'fundingRate': '0.0001'}]
                return [{'fundingTime': h1_ms, 'fundingRate': '0.0002'}]
            return [[h1_ms - 3_600_000, '0', '0', '0', '0.00015']]
        f_set, f_cur = snr_bot.dual_funding_check('SOLUSDT', h1_ms, iv_map={'SOLUSDT': 8.0}, get_fn=fake_get, retry_delays=(0, 0, 0))
        self.assertEqual(calls['fr'], 3)
        self.assertAlmostEqual(f_set, 0.0002, places=6)
        self.assertIsNotNone(f_cur)

    def test_older_config_file_is_cut_to_three_per_side(self):
        with tempfile.TemporaryDirectory() as d:
            orig = snr_bot.CONFIG_FILE; snr_bot.CONFIG_FILE = os.path.join(d, 'snr_bot_config.json')
            try:
                def load(**kw):
                    with open(snr_bot.CONFIG_FILE, 'w', encoding='utf-8') as f: json.dump(kw, f)
                    c = snr_bot.load_config(); return c['max_xs_positions'], c['max_xb_positions'], c['gross_r_max']
                self.assertEqual(load(max_xs_positions=8, max_xb_positions=6, gross_r_max=12.0), (3, 3, 6))      # the file written by 2026.12.25.1 and older
                self.assertEqual(load(max_xs_positions=2, max_xb_positions=0, gross_r_max=1), (2, 0, 1))         # the owner's lower numbers stay
                self.assertEqual(load(max_xs_positions='8', max_xb_positions=None, gross_r_max=0), (3, 0, 6))    # 0 meant "no total limit"
                self.assertEqual(load(), (3, 3, 6))
            finally:
                snr_bot.CONFIG_FILE = orig

    def test_at_most_three_sell_and_three_buy(self):
        orig = snr_bot.confirm_snapshot, snr_bot.shadow_write, snr_bot.confirm_shadow_enrich
        snr_bot.confirm_snapshot = lambda *a, **k: {'top': 1.5, 'top_ok': True, 'score': 1, 'max': 2, 'text': 'ok'}
        snr_bot.shadow_write = snr_bot.confirm_shadow_enrich = lambda *a, **k: None
        sell = lambda n, a=0: [(f'S{i}USDT', 'SELL', 105.0, 100.0, 101.0, 'xs', {'big': 2.5}) for i in range(a, a + n)]
        buy = lambda n: [(f'B{i}USDT', 'BUY', 95.0, 100.0, 99.0, 'xb', {}) for i in range(n)]
        def fresh(have=()):
            b = self._make_bot(api=None); b.paused = False; b.balance = lambda: 300.0; b.positions = lambda: {}; got = []
            b.cfg.update({'stop_balance_usdt': 0, 'equity_stop_pct': 0})
            for sym, side, strat in have: b.st['positions'][sym] = {'strat': strat, 'side': side, 'w': 1.0, 'confirm': {'big': 2.5}}
            def open_pos(sym, side, sl, close, strat, w, **k):
                got.append((side, w)); b.st['positions'][sym] = {'strat': strat, 'side': side, 'w': w, 'confirm': {'big': 2.5}}; return True, None
            b.open_pos = open_pos; return b, got
        try:
            b, got = fresh(); b.open_signals(sell(9)); self.assertEqual(got, [('SELL', 1.0)] * 3)
            b.open_signals(sell(4, 20)); self.assertEqual(len(got), 3)                                            # SELL is full: nothing more at the next check
            b.open_signals(buy(5)); self.assertEqual(got[3:], [('BUY', 1.0)] * 3)                                 # BUY has its own three
            b, got = fresh([(f'O{i}USDT', 'SELL', 'xs') for i in range(8)]); b.open_signals(sell(2) + buy(2)); self.assertEqual(got, [])      # eight from an older version: wait until they close
            b, got = fresh([(f'O{i}USDT', 'SELL', 'xs') for i in range(4)]); b.open_signals(sell(2) + buy(3)); self.assertEqual(got, [('BUY', 1.0)] * 2)   # never more than six together
            b, got = fresh(); b.cfg['gross_r_max'] = 1; b.open_signals(sell(3)); self.assertEqual(got, [('SELL', 1.0)])                       # a lower number from the website counts
            b, got = fresh(); b.positions = lambda: {'HANDUSDT': -5.0, 'HAND2USDT': 3.0}; b.open_signals(sell(4) + buy(4)); self.assertEqual(got, [('SELL', 1.0)] * 2 + [('BUY', 1.0)] * 2)   # positions the bot does not know take a slot of their direction
            b, got = fresh([('OLDUSDT', 'SELL', 'l8')]); b.positions = lambda: {'OLDUSDT': -1.0}; b.open_signals(sell(4)); self.assertEqual(got, [('SELL', 1.0)] * 2)
            b, got = fresh([('S9USDT', 'SELL', 'xs')]); b.positions = lambda: {'S9USDT': -1.0}; b.st['pending_limits'] = {'S9USDT': {'strat': 'xs'}}; b.open_signals(sell(4)); self.assertEqual(len(got), 2)      # one coin counts once
        finally:
            snr_bot.confirm_snapshot, snr_bot.shadow_write, snr_bot.confirm_shadow_enrich = orig

    def test_gross_r_max_counts_positions_not_weight_sum(self):
        b = self._make_bot(api=None)
        b.paused = False
        b.cfg.update({'xs_enabled': True, 'xb_enabled': True, 'max_xs_positions': 8, 'max_xb_positions': 6,
                      'xs_risk_mult': 1.0, 'xb_risk_mult': 2.0, 'gross_r_max': 12.0, 'stop_balance_usdt': 0, 'equity_stop_pct': 0})
        # 6 open BUY positions with w=2.0 each (sum w = 12.0, count = 6 < 12) -> SELL must NOT be blocked!
        b.st['positions'] = {f'C{i}USDT': {'strat': 'xb', 'side': 'BUY', 'w': 2.0} for i in range(6)}
        b.positions = lambda: {f'C{i}USDT': 1.0 for i in range(6)}
        b.balance = lambda: 500.0
        opened = []
        b.open_pos = lambda sym, *a, **k: (opened.append(sym), (True, None))[1]
        orig_cf, orig_sw, orig_en = snr_bot.confirm_snapshot, snr_bot.shadow_write, snr_bot.confirm_shadow_enrich
        snr_bot.confirm_snapshot = lambda *a, **k: {'top': 1.5, 'top_ok': True, 'score': 1, 'max': 2, 'text': 'ok'}
        snr_bot.shadow_write = lambda *a, **k: None
        snr_bot.confirm_shadow_enrich = lambda *a, **k: None
        try:
            b.open_signals([('SOLUSDT', 'SELL', 105.0, 100.0, 101.0, 'xs', {})])
            self.assertEqual(opened, ['SOLUSDT'])
        finally:
            snr_bot.confirm_snapshot, snr_bot.shadow_write, snr_bot.confirm_shadow_enrich = orig_cf, orig_sw, orig_en

    def test_check_unprotected_replaces_missing_sl_and_tp_on_bot_positions(self):
        posted = []
        class Api:
            def get(self, path, params=None, signed=False):
                if path == '/fapi/v1/openAlgoOrders':
                    return []  # both SL & TP missing
                if path == '/fapi/v1/ticker/price':
                    return {'price': '100.0'}
                return []
            def post(self, path, params=None):
                posted.append((path, params))
                return {'algoId': len(posted)}
        b = self._make_bot(api=Api())
        b.positions = lambda: {'SOLUSDT': -1.0}
        b.st['positions'] = {'SOLUSDT': {'side': 'SELL', 'sl': 105.0, 'tp': 90.0}}
        orig_notify, orig_save = snr_bot.notify, snr_bot.save_state
        snr_bot.notify = lambda *a, **k: None
        snr_bot.save_state = lambda st: None
        try:
            b.check_unprotected_positions()
            types = [p['type'] for path, p in posted if path == '/fapi/v1/algoOrder']
            self.assertEqual(types, ['STOP_MARKET', 'TAKE_PROFIT_MARKET'])
        finally:
            snr_bot.notify, snr_bot.save_state = orig_notify, orig_save


if __name__ == '__main__':
    unittest.main()
