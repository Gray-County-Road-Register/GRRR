"""Run python -m unittest discover -s backend -p test_reconcile_road_budget.py"""
import unittest

from reconcile_road_budget import FUND, fund_amounts, read, reconcile, table_payments, unique


def meeting(day, first):
    table = {"complete": True, "total_cents": 150, "warrant_numbers": f"#{first}- #{first+1}",
             "rows": [{"fund": FUND, "cents": 101}, {"fund": "Payroll", "cents": 49}]}
    return {"id": "bocc-" + day, "date": day, "warrants": [table],
            "actions": [{"amounts_cents": [99999999]}]}


def fixture():
    days = [f"2026-{m:02}-{d}" for m in range(1, 11) for d in (12, 24)]
    days[-1] = "2026-10-30"
    page = "Adopted annual budget<b>$1,000</b>Payments listed in the minutes<b>$20.20</b>"
    page += "".join(f'<a href="/docs/2026/{day}/minutes.pdf">day · $1.01</a>' for day in days)
    actual = [{"label": "Highways and Streets", "amount": 800},
              {"label": "Transfer to Special Highway", "amount": 30},
              {"label": "Reimbursed Expense", "amount": -10}]
    budgets = {
        "2024": {"funds": {FUND: {"actual": 820, "actual_source_year": 2026}},
                 "detail": {FUND: {"actual_source_year": 2026, "actual": actual}}},
        "2026": {"funds": {FUND: {"authority": 1000}},
                 "detail": {FUND: {"adopted": [{"label": "Road", "amount": 1000}]}}},
    }
    days.append("2026-11-16")
    return {"schema": 1, "budgets": budgets,
            "meetings": [meeting(day, i * 2) for i, day in enumerate(days)]}, page


class BudgetTests(unittest.TestCase):
    def test_separate_actual_authority_and_listed_payments(self):
        result = reconcile(*fixture())
        self.assertEqual(result["actual2024Dollars"], 820)
        self.assertEqual(result["adopted2026Dollars"], 1000)
        self.assertEqual(result["listedThroughOct30Cents"], 2020)
        self.assertEqual(result["listedThroughNov16Cents"], 2121)
        self.assertIsNone(result["segmentAllocation"])
        self.assertIsNone(result["maintenanceOnlyCost"])
        self.assertIsNone(result["remainingBalance"])
        self.assertFalse(result["transactionsVerified"])

    def test_displaced_or_missing_amount_and_stale_control(self):
        data, page = fixture()
        for old, new in (("1.01", "1.02"), ("20.20", "20.21"), ("1,000", "1,001")):
            with self.assertRaises(ValueError):
                reconcile(data, page.replace(old, new, 1))
        data["meetings"].pop()
        with self.assertRaises(ValueError):
            reconcile(data, page)
        data["budgets"]["2024"]["detail"][FUND]["actual"][2]["amount"] = 10
        with self.assertRaises(ValueError):
            fund_amounts(data["budgets"], 2024, "actual")

    def test_incomplete_duplicate_or_invalid_table(self):
        for mutation in ({"complete": False}, {"total_cents": 149}, {"warrant_numbers": "?"},
                         {"rows": [{"fund": FUND, "cents": 75}] * 2},
                         {"rows": [{"fund": "Other", "cents": 150}]},
                         {"rows": [{"fund": FUND, "cents": 150.0}]},
                         {"rows": [{"fund": FUND, "cents": True}], "total_cents": 1}):
            row = meeting("2026-03-12", 100)
            row["warrants"][0].update(mutation)
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                table_payments([row])

    def test_duplicate_meeting_or_range(self):
        first = meeting("2026-03-12", 100)
        for second in (first, meeting("2026-03-28", 100)):
            with self.assertRaises(ValueError):
                table_payments([first, second])

    def test_ambiguous_ranges_are_flagged(self):
        rows = [meeting("2026-03-12", 100), meeting("2026-03-28", 101), meeting("2026-04-12", 110)]
        rows[-1]["warrants"][0]["warrant_numbers"] = "#110- #99"
        _, flags = table_payments(rows)
        self.assertEqual(flags, {"2026-03-28": "overlap with earlier range",
                                 "2026-04-12": "reversed range"})

    def test_revised_bytes_and_duplicate_keys(self):
        with self.assertRaises(ValueError):
            read(b"{}", "")
        with self.assertRaises(ValueError):
            unique([("schema", 1), ("schema", 1)])
