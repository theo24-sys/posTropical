<div align="center">
<img width="1200" height="475" alt="Tropical Dreams POS" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# Tropical Dreams POS — `posTropical`

A point-of-sale and back-office system for **Tropical Dreams**, a coffee house in Lodwar, Kenya.

It runs the counter: fast order entry from a photo menu, dine-in / take-away tickets, table numbers, pending guest bills, printed receipts and M-Pesa / card settlement. It also runs the back office: menu and price management, staff and roles, live stock with automatic recipe deductions, cash counts, expenses and reports.

All prices are in **KES**. Staff work from phones and tablets, so the whole app is offline-first: orders taken without a network are queued on the device and pushed to the cloud as soon as it reconnects.

## Features

**Front of house**
- Photo menu grid with 19 categories and instant search
- One-tap add to cart, quantity bumping and per-item removal
- Dine-in (table 1–8) or Take Away, with the table number carried onto the ticket
- Guest bills saved as **Pending**, then settled by ticking the payment method on the receipt — or resumed later from the active-bills list
- Receipt printing, including a friendly AI-written message on the bill
- Day specials (e.g. Friday shakes, Saturday pizza, Sunday iced coffee) shown with the old price struck through

**Back office (Admin)**
- Menu item editor (name, price, category, image, description, stock, low-stock threshold)
- Staff accounts and role management
- Kitchen inventory with **automatic deduction** — checkout consumes the raw ingredients a dish uses, via `KITCHEN_RECIPES`
- Daily stock counts submitted by chef / waiter from a phone, applied to master inventory and kept as history
- Expenses (rent, utilities, restock, salaries, wastage, maintenance) with supplier source and unit costs
- Transactions history with status changes back to Paid
- Analytics and reports over sales, items and stock
- Audit log of logins, sales, voids, cart clears, settlements, stock updates and expense entries
- Supplier portal — suppliers see their deliveries and record what they brought

**Platform**
- Offline-first: IndexedDB (`services/db.ts`) mirrors the cloud, queues unsynced orders and auto-syncs when the network returns
- Live inventory over Supabase Realtime, so a sale on one device updates stock on every other
- KRA / eTIMS (DigiTax) fields on menu items, receipts and sale records
- PWA installable on a phone or tablet

## Tech stack

| Layer | What it uses |
| --- | --- |
| UI | React 18 + TypeScript, Vite 5 |
| Styling | Tailwind CSS 3, `lucide-react` icons |
| Routing | React Router 6 |
| Data | Supabase (Postgres + Realtime) |
| Offline store | IndexedDB via `idb` |
| AI | Google Gemini (`@google/genai`) for receipt messages |
| Server | Express (`server.js`) for the production start script |

## Project structure

```
posTropical/
├── App.tsx                 # App shell, state, checkout & sync logic, routing
├── index.tsx               # React entry point
├── types.ts                # Category enum, MenuItem, CartItem, SaleTransaction, ReceiptData, …
├── constants.ts            # Currency, branding, users, kitchen inventory, recipes, MENU_ITEMS
├── config.ts               # Supabase config (env with local fallbacks)
├── components/
│   ├── LoginScreen.tsx     # PIN login, role-routed
│   ├── MenuItemCard.tsx    # Menu tile
│   ├── CartSidebar.tsx     # Cart, order type, table, totals, checkout
│   ├── ReceiptModal.tsx    # Printable guest bill / receipt
│   ├── TransactionsPage.tsx
│   ├── AdminDashboard.tsx  # Back-office hub
│   ├── InventoryPage.tsx
│   ├── RecipePage.tsx
│   ├── StockCountPage.tsx
│   ├── SupplierPage.tsx
│   ├── AnalyticsTab.tsx
│   └── ReportsTab.tsx
├── services/
│   ├── supabase.ts         # DB: users, menu, inventory, transactions, expenses, audit, promotions
│   ├── db.ts               # LocalDB: IndexedDB mirror & offline order queue
│   └── geminiService.ts    # Receipt message generation
├── db_setup.sql            # Seeds / refreshes the menu_items table
├── specials_setup.sql      # Adds the special-price columns and sets this weekend's prices
├── server.js               # Express server for `npm start`
└── vite.config.ts, tailwind.config.js, postcss.config.js, tsconfig.json
```

> Menu prices come from the Supabase `menu_items` table at runtime; `MENU_ITEMS` in `constants.ts` is the reference catalogue, and `REMOVED_MENU_ITEM_IDS` retires old IDs from the cloud menu on the next build.

## Roles

Six roles, each landing on its own view after PIN login:

- **Admin** — full access, plus the back office
- **Cashier** — counter sales and settlement
- **Waiter** — table orders, pending bills
- **Chef** — kitchen view and stock counts
- **Barista** — bar orders and stock counts
- **Supplier** — supplier portal only

Users are managed in the `users` table (PIN-based, no email/password).

## Menu categories

BREAKFAST · SOUP & SALADS · BITINGS · COFFEE (DOUBLE) · TEAS · SOFT DRINKS · ICED COFFEE · SHAKES · SMOOTHIES · FRESH JUICES · LEMONADES · MOCKTAILS · BAKERY & PASTRIES · MAIN COURSES · BURGERS / BURRITOS & SANDWICHES · SANDWICHES · DESSERTS · SIDES · PIZZA

Payment methods: Cash · M-Pesa · Card · Co-Op · KCB.

## Day specials

A special price lives on the menu item itself, in four columns on `menu_items`:

| Column | Meaning |
| --- | --- |
| `promo_price` | the special price |
| `promo_start` / `promo_end` | the window it applies to (Nairobi time, end exclusive) |
| `promo_label` | badge text on the tile, e.g. `Friday Shake` |

Outside the window the normal `price` is charged, so nothing has to be switched back on Monday. Because the window is per item, each day can carry its own offer — Friday shakes, Saturday pizza, Sunday iced coffee — with no overlap and no one switching prices by hand.

- `DB.getMenuItems()` maps the columns onto `promoPrice` / `promoStart` / `promoEnd` / `promoLabel`.
- `effectivePrice(item)` in `constants.ts` decides what to charge; `MenuItemCard` shows the special plus the old price struck through, and `addToCart` puts that price on the cart line so subtotal, receipt, transactions and eTIMS totals all agree.
- `specials_setup.sql` creates the columns, splits the combined vanilla/strawberry/chocolate shake into three items, and sets the current week's offers (Friday shakes, Saturday pizza, Sunday iced coffee). Re-run it with new dates each week.

## Run locally

**Prerequisites:** Node.js 18+

```bash
npm install
```

Create `.env.local` in the project root:

```bash
VITE_SUPABASE_URL=your-supabase-project-url
VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
GEMINI_API_KEY=your-gemini-api-key
```

Then:

```bash
npm run dev      # Vite dev server
npm run build    # type-check + production build
npm run preview  # preview the build
npm start        # build, then serve with Express
```

## Database

The app expects these Supabase tables: `menu_items`, `inventory`, `users`, `transactions`, `expenses`, `audit_logs`, `promotions`.

- `db_setup.sql` **reseeds** `menu_items` (it starts with a `DELETE FROM public.menu_items`). It also wipes any running specials, so run `specials_setup.sql` afterwards.
- Inventory is deducted automatically at checkout through `KITCHEN_RECIPES` in `constants.ts` — add a recipe entry for any dish that should consume stock.
- The old whole-cart discount still works: `promotions` holds a `discount_percent` with a date window, and the app applies the newest active row as a percentage off the cart. Any active row **stacks on top of** the item specials, so leave it inactive during a promo weekend.

## Known limitations

- `services/supabase.ts` still contains a hardcoded Supabase URL and anon key. Moving both to the env vars already read in `config.ts` is recommended before the repo goes further public.
- `db_setup.sql` seeds data only; table creation is not scripted (the specials columns are added by `specials_setup.sql`).
- Specials apply to new cart lines only: a bill left open past a window's end keeps the price it was rung at.

## Deploy

Built as a static bundle with an Express wrapper for hosting that expects a Node server (Render / Vercel-style). Set the same three environment variables in the host's dashboard. In AI Studio: https://ai.studio/apps/drive/1kyUYZnN21_b0xLina_hox8NEzOMoS7TT
