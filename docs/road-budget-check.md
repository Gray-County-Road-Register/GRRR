# Road and Bridge payment reconciliation

This is a dated source check for [the source catalog](https://github.com/Gray-County-Road-Register/GRRR/pull/49). It leaves the site unchanged. The [cost allocation study](https://github.com/Gray-County-Road-Register/GRRR/issues/50) still needs records identifying activities and locations.

## What the minutes support

| 2026 Road and Bridge fund | Published payment entries |
|---|---:|
| 20 meetings through October 30 in the GRRR snapshot | $2,880,262.63 |
| [November 16 minutes, PDF page 1](https://xxdccole.github.io/gray-county-watch/docs/2026/2026-11-16/minutes.pdf) | $131,108.78 |
| 21 meetings through November 16 in the checked archive | $3,011,371.41 |

Each table sums to its reported all-funds total. Every October and earlier date and amount matches the snapshot. The archived [May 15](https://xxdccole.github.io/gray-county-watch/docs/2026/2026-05-15/minutes.pdf) warrant range runs backward. The [May 29](https://xxdccole.github.io/gray-county-watch/docs/2026/2026-05-29/minutes.pdf) range overlaps earlier numbers. The checker preserves the fund entries and flags the two ranges for review against the warrant register. Neither anomaly by itself establishes a duplicate payment.

The 2026 adopted authority of $4,366,000 is a spending limit. The minutes contain fund payment totals, with payroll shown separately. They do not determine a remaining balance, an annual cost or a maintenance-only amount. The check excludes purchase approvals and does not add countywide payroll.

## Comparing years and accounting bases

The [2026 budget archive](https://github.com/xxdccole/gray-county-watch/blob/8b0ec9e3a0bae5abcfde9796ed63ef9d9e58f5bd/text/budgets/2026/adopted-budget.txt) reports 2024 actual highways and streets of $4,300,699, a $111,481 transfer and a reimbursement credit of $82,181. The three lines total $4,329,999. The [2024 audit, schedule 2-2](https://admin.ks.gov/browse/files/efdea7d3ccb04d7cafbfed83e8873da6/download) reports $4,300,700 and $4,330,000 respectively for the gross and fund amounts. Preserve the $1 difference by source. Use the audited amount for regulatory expenditure comparisons.

When consolidating road spending, remove the transfer before adding external Special Highway expenditures. The 2024 calculation is $4,330,000 − $111,481 + $177,593 = $4,396,112. This broader measure includes activities beyond maintenance. Keep Special Bridge, capital purchases, general benefits and equipment allocations separate until the ledger supports their classification. Do not add equipment usage rates and full purchases for the same resource.

## Reproduce without changing the public page

Use the exact [GCW budget.json](https://github.com/xxdccole/gray-county-watch/blob/8b0ec9e3a0bae5abcfde9796ed63ef9d9e58f5bd/data/budget.json) in a separate GCW checkout. From the GRRR repository root run

```sh
python -m unittest discover -s backend -p test_reconcile_road_budget.py
python backend/reconcile_road_budget.py ../gray-county-watch/data/budget.json
```

The script checks the source hash, schema, date coverage, duplicate keys, fund detail and payment totals. It reads dollars for annual budgets and integer cents for warrant tables. Its source date and meeting checks deliberately describe this snapshot. When the archive changes, review the new minutes, warnings and table coverage before updating the pin and expectations.

The legacy page generator expects one line per fund and can miss split rows. It also writes a full replacement page without the source catalog. Do not use it to refresh this draft. A later refresh should use verified GCW tables and preserve the catalog.

## Evidence required for a road-level amount

1. Tie transaction identifiers, activity codes, credits, grants and transfer pairs to fund totals. Keep payroll, contracts, equipment and materials distinct.
2. Link each eligible line to a work order or invoice with a documented road extent and service date. Record splits and a reason for each split. Keep unresolved and shared costs separate.
3. Reconcile direct, allocated, overhead and unallocated amounts to the same accounting basis. Report both dollar coverage and mileage coverage. Divide only verified road-specific maintenance costs by the matching maintained centerline miles for that period.

The current script returns null for a maintenance-only cost, remaining balance and road allocation. A missing location cannot establish zero work on a road.
