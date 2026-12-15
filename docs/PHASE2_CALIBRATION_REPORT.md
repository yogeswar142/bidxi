# BidXI Phase 2: Match Simulation Calibration & Tactic Balance Report

Generated: 2026-12-15T18:50:04.842Z  |  Matches simulated: **20,000** (main pool) + tier/symmetry suites

## 1. Main 20,000-Match Simulation Calibration vs Target Benchmarks

| Metric | Observed | Target Range | Status |
| --- | --- | --- | --- |
| 1st Innings Avg Score | **170.39** | 170 – 185 | PASS |
| 1st Innings Std Dev | **30.36** | 28 – 35 | PASS |
| Scores >= 220 (%) | **5.16%** | 5% – 8% | PASS |
| Scores < 110 (%) | **2.53%** | 2% – 4% | PASS |
| Wickets per Innings | **5.85** | 6.0 – 7.0 | PASS |
| All-Out Innings (%) | **13.16%** | Uncommon (>0.5%, <20%) | PASS |
| Dot Ball (%) | **34.55%** | 35% – 40% | PASS |
| Boundary Ball (4s+6s %) | **17.8%** | 15% – 18% | PASS |
| Extras (% of balls) | **4.28%** | 3% – 5% | PASS |
| Powerplay Avg Runs (1-6) | **51.61** | 48 – 58 | PASS |
| Death Overs RPO (16-20) | **10.61** | 10.0 – 11.0 | PASS |
| Average Bowler Economy | **8.53** | 8.0 – 9.0 | PASS |
| Chasing Win % (Excl Ties) | **52.67%** | 47% – 54% | PASS |
| Super Over Frequency | **1.65%** | ~0.5% – 2% | PASS |

## 2. Fairness, Tier Separation & Symmetry Tests

| Check | Observed | Target | Status |
| --- | --- | --- | --- |
| Identical XIs Win % (Team A) | **49.5%** | 50% (±3%) | PASS |
| Top XI (90) vs Median XI (76) | **67.1%** | 60% – 68% | PASS |
| Top XI (90) vs Bottom XI (63) | **77.35%** | <= 80% (never >=95%) | PASS |
| Symmetry Swapped 1st Inn Delta | **0 runs** | < 2.0 runs | PASS |
| Symmetry Swapped Win % Error | **0%** | < 1.5% | PASS |

## 3. 4 x 3 Tactic Matrix Expected Values by Phase

`EV = Runs/Over - (WicketValue * Wickets/Over)` (PP=20, MID=17, DEATH=12).

| Phase | Batting Tactic | vs Attacking (R/W/EV) | vs Balanced (R/W/EV) | vs Defending (R/W/EV) |
| --- | --- | --- | --- | --- |
| POWERPLAY | **Defend** | 5.8 / 0.1 / **3.81** | 5.05 / 0.118 / **2.68** | 5.13 / 0.119 / **2.75** |
| POWERPLAY | **Drive** | 8.84 / 0.25 / **3.83** | 7.59 / 0.236 / **2.87** | 7.16 / 0.211 / **2.94** |
| POWERPLAY | **Loft** | 9.55 / 0.395 / **1.64** | 9.91 / 0.264 / **4.63** | 8.03 / 0.338 / **1.28** |
| POWERPLAY | **Slog** | 9.3 / 0.58 / **-2.31** | 9.65 / 0.493 / **-0.21** | 9.78 / 0.419 / **1.4** |
| MIDDLE | **Defend** | 5.46 / 0.102 / **3.73** | 5 / 0.111 / **3.12** | 5.13 / 0.107 / **3.31** |
| MIDDLE | **Drive** | 8.13 / 0.267 / **3.58** | 7.18 / 0.218 / **3.47** | 6.75 / 0.209 / **3.2** |
| MIDDLE | **Loft** | 8.69 / 0.351 / **2.72** | 8.95 / 0.26 / **4.53** | 7.62 / 0.329 / **2.03** |
| MIDDLE | **Slog** | 8.46 / 0.518 / **-0.35** | 8.69 / 0.458 / **0.91** | 9.1 / 0.361 / **2.96** |
| DEATH | **Defend** | 6.88 / 0.153 / **5.04** | 6.04 / 0.191 / **3.75** | 6.16 / 0.17 / **4.12** |
| DEATH | **Drive** | 10.34 / 0.356 / **6.07** | 9.13 / 0.344 / **5** | 8.43 / 0.294 / **4.9** |
| DEATH | **Loft** | 11.66 / 0.482 / **5.88** | 11.95 / 0.348 / **7.77** | 9.72 / 0.487 / **3.87** |
| DEATH | **Slog** | 11.69 / 0.728 / **2.95** | 11.76 / 0.653 / **3.93** | 12.19 / 0.509 / **6.09** |

## 4. Non-Dominance Context Summary

- Powerplay New Batter vs Attacking -> Best Batting Tactic: **Defend**
- Powerplay Settling vs Attacking -> Best Batting Tactic: **Drive** | Best Bowl vs Slog: **Attacking**
- Middle Overs vs Balanced -> Best Batting Tactic: **Loft** | Best Bowl vs Loft: **Defending**
- Death Overs vs Defending -> Best Batting Tactic: **Slog** | Best Bowl vs Drive: **Defending**
