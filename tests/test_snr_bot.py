import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'public', 'bot'))
import snr_bot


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


if __name__ == '__main__':
    unittest.main()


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
    def get(self, path, p, signed=False):
        self.calls.append(('GET', path, dict(p))); return {'executedQty': '6.7', 'status': 'FILLED', 'avgPrice': '87.58'}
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
    def test_defaults_and_remote_bounds_for_clean_1sell_1buy(self):
        self.assertEqual(snr_bot.BOT_VERSION, '2026.12.14.1')
        self.assertEqual(snr_bot.X1S_MIN_VOL, 50_000_000)
        self.assertEqual(snr_bot.DEFAULT_CONFIG['min_volume_usdt'], 20_000_000)
        self.assertAlmostEqual(snr_bot.X1B_TRIG, 0.014, places=6)
        self.assertEqual(snr_bot.DEFAULT_CONFIG['max_xs_positions'], 8)
        self.assertFalse(snr_bot.DEFAULT_CONFIG['ob_enabled'])
        self.assertEqual(snr_bot.DEFAULT_CONFIG['max_ob_positions'], 0)
        self.assertEqual(snr_bot.Bot.REMOTE['max_xs_positions'], ('num', 0, 8, 0))

    def test_x1b_btc_trigger_fires_at_14pct_and_skips_135pct(self):
        # 220 rising H1 bars and 60 rising D1 bars so D1 > EMA50 and H1 > EMA200
        d1 = [[i * 86400, 100.0 + i, 101.0 + i, 99.0 + i, 100.5 + i, 1e9] for i in range(60)]
        h1_base = [[i * 3600, 100.0 + i * 0.05, 100.5 + i * 0.05, 99.5 + i * 0.05, 100.0 + i * 0.05, 1e8] for i in range(220)]
        c_prev2 = h1_base[-3][4]

        h1_below = [list(r) for r in h1_base]
        h1_below[-1][4] = c_prev2 * 1.0135
        self.assertIsNone(snr_bot.x1b_btc_trigger(h1_below, d1))

        h1_above = [list(r) for r in h1_base]
        h1_above[-1][4] = c_prev2 * 1.0142
        res = snr_bot.x1b_btc_trigger(h1_above, d1)
        self.assertIsNotNone(res)
        self.assertGreaterEqual(res[0], 0.014)

    def test_scan_x1s_enforces_50m_volume_floor(self):
        checked = []
        b = object.__new__(snr_bot.Bot)
        b.cfg = {'xs_enabled': True, 'max_xs_positions': 8}
        b.st = {'x1s_watch': {}}
        b.api = None
        b.btc_24h = lambda now_s: 0.0
        b.liq = {'syms': ['LOWVOLUSDT', 'HIGHVOLUSDT'], 'd1_dn': {'LOWVOLUSDT': True, 'HIGHVOLUSDT': True},
                 'vol30': {'LOWVOLUSDT': 30_000_000.0, 'HIGHVOLUSDT': 60_000_000.0}}
        b.liquid_coins = lambda now_s: b.liq['syms']
        orig_ck = snr_bot.closed_klines
        orig_save = snr_bot.save_state
        try:
            def fake_ck(api, sym, iv, lim, now_s):
                checked.append(sym)
                return []
            snr_bot.closed_klines = fake_ck
            snr_bot.save_state = lambda st: None
            b.scan_x1s(1_700_003_620, 1_700_003_600)
        finally:
            snr_bot.closed_klines = orig_ck
            snr_bot.save_state = orig_save
        self.assertEqual(checked, ['HIGHVOLUSDT'])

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
                self.assertTrue(lines[0].endswith(',spot_perp_div_4h'))
                self.assertTrue(lines[1].endswith(',-0.00250'))
            finally:
                snr_bot.SHADOW_FILE = orig
