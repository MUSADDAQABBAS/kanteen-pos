# CampusMart user guide

## Part 1: For cashiers

### Getting an account
On the sign-in page choose **Request an account**, fill in your name, a username and a password, and send it.
The owner approves it and chooses your outlet; after that you sign in with that username and password.

### Start of the day
1. Sign in with your username and password. The **sale screen** opens.
2. Count the cash in the drawer and type it in **Open your shift**.
3. You are ready when the screen says **Ready to scan**.

### Making a sale
- **Scan** each item. You do not need to click anywhere first. Scanning the same item again adds one more.
- **Food and tea** (samosa, chai…): tap the picture under **Quick items**, or pick a category tab.
- **Find an item** without a barcode: press **F3** and type part of the name, then Enter.
- **Change the quantity**: tap the line, then **−** / **+**, or type the number.
- **Remove a line**: tap it and press the red bin (or the **Delete** key).
- A low "buzz" sound and a message mean the barcode is not known. Put the item aside and tell the manager.

### Taking payment: **F2**
- **Cash**: type the amount the customer gives you (for example `500`) and press **Enter**.
  Or press **F6** for the exact amount, or **F7 / F8 / F9** for Rs 500 / 1,000 / 5,000.
  The **change due** is shown in large numbers.
- **Card**: press **F3**, then Enter. **Mobile wallet** (JazzCash, Easypaisa): press **F4**, type the
  transaction ID, then Enter. **Bank transfer**: click it and type the reference.
- **Split payment** (part cash, part card): enter the first part, choose the next method, and enter the rest.
- **On account** (student or staff credit): first press **F8** and choose the customer, then choose *On account*.
- The receipt prints by itself. To print it again: **Reprint**, or Menu → Sales, reprint and refunds.

### Other buttons
| Key | What it does |
|---|---|
| F4 | **Hold** the cart (the customer forgot their wallet) and serve the next person |
| F6 | Bring back a held cart |
| F7 | Discount on the whole sale or one line. Above your limit a manager types their PIN at payment |
| F8 | Add a customer |
| F9 | Clear the cart (asks first) |

### When the internet is down
The top bar shows **Offline**. Keep selling: **cash, card, wallet and bank** sales still work and receipts
still print. Sales are kept safely on this computer and sent automatically when the internet returns.
The bar shows how many are **waiting to sync**. Do not clear the browser data on a counter PC.

Not possible while offline (the screen tells you): sales on account, discounts above your limit,
refunds and voids, cash in/out, opening or closing a shift.

### Refunds and voids
Menu → **Sales, reprint and refunds** → type or scan the receipt number.
- **Void** cancels a whole sale from your current shift (for example a wrong item scanned).
- **Refund** returns some items from any earlier sale. Choose for each item whether it goes **back to stock**
  or to **waste** (damaged or opened).
- Both need a reason, and a manager must choose their name and type their PIN on your screen.

### Cash in / out
Menu → **Cash in / out** for money that is not a sale: float top-up, or buying milk from the till. Always write why.

### End of the day: close your shift
Menu → **Close shift**. Count the notes and coins and type how many of each. The total is added up for you.
Press **Close shift**. You then see how much the system expected and whether the drawer is
**exact, short or over**. Print the shift report and give it to the manager with the cash.
If sales are still waiting to sync, connect to the internet and wait a moment before closing.

---

## Part 2: For the owner (and managers)

### Every day
- **Dashboard** shows today live: sales, gross profit, number of sales, average sale, sales by hour
  compared with the same day last week, each outlet, payment methods, top items, low stock, open counters
  and the latest sales. It works on your phone.
- **Alerts** (bell): low stock, items close to expiry, cash differences, stock below zero, sales sold at an
  old price, and **Sales to review**. Click an alert to go to the right page.

### Prices and products: **Products**
- Add products one by one, or **Import CSV** (download the template first). The import shows every row's
  problems and saves nothing until the file is clean.
- **Packaged**: bought ready to sell, with a barcode. **Prepared**: made in the outlet (samosa, chai);
  give an *estimated cost per item*. **Ingredient**: flour, oil, milk; bought and counted, never sold.
- A product without a barcode can get an **internal barcode**, and you can **print labels** (select products → Print labels).
- To change many prices at once: select products → **Change prices** (by %, by rupees, or a new price).
  Old sales and reports never change when prices change.
- Different price at one outlet: open the product → **Outlet prices**.

### Stock: **Purchases** and **Stock**
- **Receive stock**: scan the items off the delivery, type the cost of each, choose the supplier, save.
  Average cost is updated automatically. To correct a delivery, use **Return goods** on the supplier.
- **Stock → Change stock**: opening stock, adjustments (with a reason), **waste**, and ingredient usage.
- **Quantity prepared**: if you track prepared food, enter today's batch here.
- **Counts**: start a count, scan and type what is on the shelf, then post. The system figure is hidden while
  counting, so the count stays honest. Items that went below zero are flagged for counting.
- **Transfers**: move stock between outlets.

### Money
- **Expenses**: gas, wages, repairs, with a photo of the receipt. Stock and ingredient purchases are *not*
  expenses; they are already counted in cost of goods.
- **Customers**: credit limits, what each student or staff member owes, **Record payment** when they pay,
  and a printable statement.
- **Reports**: pick a report and a period (Today, This week, This month…), then **Print**, **CSV** or **Excel**.
  - **Profit and loss**: net sales, cost of goods, gross profit, waste and shortages, expenses and net
    profit, compared with the previous period.
  - **Ingredient variance**: compares the ingredients actually used with the estimated cost of prepared food
    sold. If the difference stays positive, raise the estimated costs (or look for waste).
  - **Cash differences**, **voids and refunds** and **discounts** show who did what.

### Shifts and sales
- **Shifts**: every shift's float, sales by payment method, cash in/out, count and difference. If a cashier
  left without closing, a manager can close their shift here.
- **Sales**: every receipt with its items, payments and refunds. Flags show sales made offline, sold at an
  old price, or discounted above the limit offline.
- **Sales to review**: offline sales the server could not accept. Nothing is ever thrown away: **Retry**
  after fixing the cause, or **Dismiss** with a note about how the money was handled.

### Settings and control (owner only)
- **Settings**: business details, receipt header, footer and logo, sales tax %, discount limits for managers
  and cashiers, whether managers can see cost and profit, scanner timing, quick cash amounts, outlets,
  counters (terminals) and staff accounts.
- **Account requests**: new staff can ask for an account from the sign-in page. Requests appear at the top of
  Settings → Users (and as an alert). Choose the role and outlets and approve, or reject with a reason. Nobody
  can sign in or pick their own role until you approve.
- **Audit log**: sign-ins, price changes, discounts, voids, refunds, stock changes, user and settings
  changes: who did it, when, and the old and new values.
