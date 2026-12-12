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
