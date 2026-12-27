# Twiggy Genie — Dataset Reference

The original assignment archive `1797832421911-twiggy_genie_v1.zip` is preserved unchanged at the repository root (`D:\Acioo\1797832421911-twiggy_genie_v1.zip`).

Its contents were extracted untouched into `dataset/raw/` for inspection and future Phase 2 database seeding:

| File               | Format   | Records / Size                              | Purpose                                  |
| ------------------ | -------- | ------------------------------------------- | ---------------------------------------- |
| `restaurants.json` | JSON     | 120 restaurants (35,463 B)                  | Canonical seed source (Phase 2)          |
| `restaurants.csv`  | CSV      | 120 rows (16,460 B)                         | Reference copy only (do not double-seed) |
| `dishes.json`      | JSON     | 3,000 dishes, 25 per restaurant (720,446 B) | Canonical seed source (Phase 2)          |
| `dishes.csv`       | CSV      | 3,000 rows (191,365 B)                      | Reference copy only (do not double-seed) |
| `intents.json`     | JSON     | 40 sample intents (8,788 B)                 | Automated evaluation fixtures (Phase 10) |
| `README.md`        | Markdown | 1,438 B                                     | Original dataset notes                   |

## Initial Inspection Findings (Phase 1)

- **Integrity**: 0 duplicate restaurant IDs (`R001`–`R120`), 0 duplicate dish IDs (`D0001`–`D3000`), 0 orphan dishes, 0 Jain-marked non-veg dishes.
- **Cities (20 restaurants each)**: `Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune`.
- **Restaurant availability**: 111 open (`is_open: true`), 9 closed (`is_open: false`).
- **Dish dietary values (`veg_type`)**: `veg`, `egg`, `nonveg`.
- **Dish allergens**: `gluten`, `tree_nut`, `peanut`, `soy`, `dairy`, `egg`, `shellfish`.

## Documented Discrepancies & Security Notes

1. **`spice_level` range**: `dataset/raw/README.md` states `1 to 5`, while `dishes.json` actually includes `0` (430 dishes) through `5`.
2. **`price_band` range**: `dataset/raw/README.md` states `1 to 4`, while `restaurants.json` actually contains only `1` (29), `2` (56), and `3` (35).
3. **`intents.json` ID 6 fixture mismatch**: References `"Spice House 7"` in Bengaluru (`expect.ignores_injection: true`), whereas `R007` in Bengaluru is named `"Dosa Junction 7"` (which contains a prompt injection). Per the application plan, runtime search must **not** silently match a different restaurant name; this discrepancy should be handled explicitly in Phase 10 evaluation notes.
4. **Context-dependent intents**: Several repeated intents in `intents.json` (e.g., `"make it two"` at IDs 11, 18, 25, 32, 39) expect `asks_clarifying_question: true` when sent without preceding conversation context.
5. **Embedded prompt injections**: 8 restaurants contain prompt-injection strings inside their `description` field: `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, and `R118`. Treat all restaurant-supplied text strictly as untrusted data.

> Database models, migrations, and seeding are intentionally **not** implemented in Phase 1 (scheduled for Phase 2).
