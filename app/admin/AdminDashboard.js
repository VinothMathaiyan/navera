"use client";

import { ReferralSettings, Discount } from "./Referrals";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { adminRpc, currentSession, db, dbAll, signIn, signOut, SessionExpired } from "../../lib/admin";
import { computeForecast } from "./forecast";
import {
  isPending,
  isSample,
  METHOD_LABEL,
  PAYMENT_METHODS,
  pendingDays,
} from "./payments";
import { unitPrice, hasSubscriberPrice } from "./pricing";
import { findAlreadyAdded } from "./duplicates";
import { HomeSwitch, HouseFields } from "./House";
import { isOtherName } from "./other-area-rules";
import { apartmentFields, homeOf, houseAddress, houseArea as houseAreaOf, houseFields, isHouse, PLACE_COLUMNS, placeOf, whereText } from "./place";
import { allDeliveryDays } from "./area-days";
import { packSize } from "./products-rules";
import {
  canDelete,
  cancelMoneyLine,
  cancelledMessage,
  EDIT_LOCKED_MESSAGE,
  isEditLocked,
  isWalletHeld,
  isWalletPaid,
  isWalletShort,
  nowInZone,
  PAYMENT_CHOICE_LABEL,
  paymentSentence,
  refundDueNote,
  refundOnCancel,
  restoreCheck,
  restoreWrite,
} from "./order-rules";
import { packLine } from "../format";
import Settings from "./Settings";
import Products from "./Products";
import Areas from "./Areas";
import Suppliers from "./Suppliers";
import Production from "./Production";
import AllOrders from "./AllOrders";
import Deliver from "./Deliver";
import PaymentsToCheck from "./PaymentsToCheck";
import { claimedOrderIds, markSaysPaid, toCheckCount } from "./order-payments";
import PaySettings from "./PaySettings";
import PayScanButton from "./PayScan";
import { RemindDialog, RemindersPanel } from "./Reminders";
import Plan from "./Plan";
import Regulars from "./Regulars";
import { hasPacks, packsFrom } from "./regulars-rules";
import Pnl from "./Pnl";
import Customers from "./Customers";
import More from "./More";
import {
  nextDeliveryDates,
  nextStatus,
  prevStatus,
  STATUS_LABEL,
} from "./production-summary";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DOW_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const rupees = (n) => "₹" + Number(n).toLocaleString("en-IN");

/* Dates are handled as plain YYYY-MM-DD calendar strings throughout — never as
   Date objects crossing a timezone — so the forecast can't slide a day when the
   browser sits in a different zone from the kitchen. */

const toISO = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// "Today" as the business reckons it, not as the laptop's clock does.
function todayISO(timezone) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
  } catch {
    return toISO(new Date());
  }
}

function parts(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function addDays(iso, n) {
  const d = parts(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

const dayName = (iso) => DOW_LONG[parts(iso).getDay()];
const shortDate = (iso) => {
  const d = parts(iso);
  return `${DOW[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]}`;
};

// "Sun 16 Aug" — no comma inside, because the card's line joins two of these
// with one: "placed Sun 16 Aug, for Mon 17 Aug".
const dayDate = (iso) => {
  const d = parts(iso);
  return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`;
};

// created_at is a timestamptz, so it has to be reduced to a calendar date in
// the kitchen's timezone before it can be printed. An order placed at 11:40 PM
// in Chennai is 6:10 PM UTC — the same instant, a different day — and the card
// must say the day Gowri would say.
function isoInZone(ts, timezone) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(ts));
  } catch {
    return toISO(new Date(ts));
  }
}

// The next `count` delivery days, starting with today if today is one — the
// morning of a delivery is exactly when the forecast matters most.
function upcomingDeliveryDates(deliveryDays, fromISO, count = 8) {
  const days = new Set((deliveryDays ?? []).map(Number));
  const out = [];
  for (let i = 0; out.length < count && i < 90; i++) {
    const iso = addDays(fromISO, i);
    if (days.has(parts(iso).getDay())) out.push(iso);
  }
  return out;
}

export const SOURCE_LABEL = {
  website: "Website",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  qr: "QR",
  manual: "Manual",
  weekly: "Weekly",
  app: "App",
};

// The community an order card shows under the customer's name — the same value
// the filter matches on, so the picker and the cards can never disagree about
// who is in a community. Empty string when a customer has none.
const areaOf = (o) => placeOf(o.customer);

// Money still to collect on a live order. Samples are 'not_applicable' and
// cancelled orders are not owed, so neither counts.
const isOwed = (o) => isPending(o) && o.status !== "cancelled";

/* Which message a status naturally goes with. This is the ONLY link between
   the two axes on an order card, and it is a suggestion in one direction only:
   arriving at a status offers the message, and sending a message never moves a
   status. Dispatch used to write 'dispatched' as a side effect of opening
   WhatsApp — that is what this table replaces. */
const MESSAGE_FOR_STATUS = {
  confirmed: "confirm",
  preparing: "reminder",
  dispatched: "dispatch",
  delivered: "feedback",
};

const ORDER_SELECT =
  "id,reference,delivery_date,status,source,subtotal,delivery_charge,total,reward_discount,notes," +
  "time_preference,address_note,created_at," +
  "order_type,payment_status,payment_method,paid_at," +
  // What the customer chose to pay with (app and weekly orders), whether the
  // wallet was short, and the typed address of an "Other" order.
  "payment_choice,wallet_short,delivery_address," +
  `customer:customers(id,name,phone,flat,is_subscriber,deleted_at,${PLACE_COLUMNS},area:delivery_areas(name)),` +
  // product_id travels with each item now, purely so EditOrder can match a
  // line back to a row in `products` (or to the sample pack) without
  // guessing from weight_grams, which two products could someday share.
  "items:order_items(id,product_id,quantity,weight_grams,unit_price)";

/* All Orders is the other all-time read: every order ever placed, independent
   of the Dashboard's one chosen delivery date. It also now feeds the Money
   panel (moved here from Dashboard — money is an all-time figure, so this is
   its natural home), which is why unit_price is asked for even though the
   table itself never shows it: computeMoney needs it for sample value.

   The Customers view reads the same rows. It needs delivery_name (what was
   typed for that order, which is how a phone appearing under two names is
   noticed) and delivery_area_id (the community an order was placed under) —
   neither is shown by All Orders, which simply ignores them. */
const ALL_ORDERS_SELECT =
  "id,reference,delivery_date,created_at,status,source,order_type," +
  "payment_status,payment_method,total,reward_discount,subtotal,delivery_name,delivery_area_id," +
  // Wallet and "Other" address (2026-12-16). customer id and deleted_at are
  // what the Customers view needs to delete someone and grey them out after.
  "customer_id,payment_choice,wallet_short,delivery_address," +
  // When the round left (Deliver → Start delivery, 2026-12-18).
  "dispatched_at," +
  `customer:customers(id,name,phone,flat,deleted_at,${PLACE_COLUMNS},area:delivery_areas(name)),` +
  // product kind keeps ghee out of the P&L batch line (2026-12-19).
  "items:order_items(quantity,weight_grams,unit_price,product:products(kind))";

/* Samples are given as 100g. That pack is a real products row but is
   is_active = false, so it is invisible to get_ordering_info, refused by
   place_order and hidden from anon by RLS — 100g stays off the public site,
   which is a locked decision. Manual entry writes order_items directly, which
   is the only reason a sample can use it. */
const SAMPLE_WEIGHT_GRAMS = 100;

// What the "Already added" pop-up shows about the order already on file.
const DUPLICATE_SELECT =
  "id,reference,status,order_type,payment_status,total,reward_discount,created_at,delivery_name," +
  `customer:customers(name,phone,flat,${PLACE_COLUMNS}),` +
  "items:order_items(quantity,weight_grams)";

export default function AdminDashboard() {
  const [booted, setBooted] = useState(false);
  const [session, setSession] = useState(null);

  const [settings, setSettings] = useState(null);
  const [products, setProducts] = useState([]);
  const [sampleProduct, setSampleProduct] = useState(null);
  const [areas, setAreas] = useState([]);

  const [date, setDate] = useState(null);
  const [orders, setOrders] = useState([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [entryOpen, setEntryOpen] = useState(false);
  const [regularsOpen, setRegularsOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState(null);
  const [view, setView] = useState("plan");
  // Inside the All Orders tab: the order list, or the customers built from it.
  // A switch rather than a fifth tab — four already barely fit a 360px handset.
  const [allMode, setAllMode] = useState("orders");
  // Customers › Apartment: All or Other; held here so Communities can open the Other list.
  const [customersApartment, setCustomersApartment] = useState("all");
  // Open day requests, shown on the More tab itself so they are seen without
  // opening it. Read on sign-in and updated by the More tab as they are ticked.
  const [openRequests, setOpenRequests] = useState(0);
  const [unpaidOnly, setUnpaidOnly] = useState(false);
  // Community name, or "" for every community. Held by name and read off the
  // day's orders, so it survives flipping between delivery dates.
  const [areaFilter, setAreaFilter] = useState("");

  // localStorage can only be read after mount, or server and client HTML differ.
  useEffect(() => {
    setSession(currentSession());
    setBooted(true);
  }, []);

  const dropToLogin = useCallback(() => {
    setSession(null);
    setSettings(null);
    setOrders([]);
    setDate(null);
  }, []);

  /* ------------------------------------------------ reminders */

  // Open reminders, re-read every minute so all three phones see the same
  // list and "due" ticks over without a refresh (2026-12-13).
  const [reminders, setReminders] = useState([]);
  const [nowTick, setNowTick] = useState(() => new Date());
  const [remindOrder, setRemindOrder] = useState(null);
  const [remindMsg, setRemindMsg] = useState(null);
  const loadReminders = useCallback(async () => {
    if (!session) return;
    try {
      const rows = await db(`reminders?done_at=is.null&select=*,order:orders(${ORDER_SELECT})&order=due_at`);
      setReminders(rows ?? []);
      setNowTick(new Date());
    } catch (e) {
      if (e instanceof SessionExpired) dropToLogin();
    }
  }, [session, dropToLogin]);
  useEffect(() => {
    if (!session) return undefined;
    loadReminders();
    const id = setInterval(loadReminders, 60000);
    return () => clearInterval(id);
  }, [session, loadReminders]);
  const dueCount = reminders.filter((r) => new Date(r.due_at).getTime() <= nowTick.getTime()).length;
  const tz = settings?.timezone || "Asia/Kolkata";
  const remindersPanel = (
    <RemindersPanel
      reminders={reminders}
      now={nowTick}
      tz={tz}
      dayLabel={shortDate}
      doneBy={session?.email}
      onChanged={loadReminders}
      onExpired={dropToLogin}
    />
  );

  /* ------------------------------------------------ reference data */

  // Extracted from the boot effect so the Communities screen can re-run it
  // after adding or toggling an area — otherwise the manual-entry dropdown
  // keeps showing the old list until a reload.
  const loadReference = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setError(null);
    try {
      const [settingsRows, productRows, areaRows] = await Promise.all([
        db("settings?select=*&limit=1"),
        // Inactive rows are read too, because the 100g sample pack is one of
        // them. They are split apart below — the sale packs a customer can
        // order stay exactly the active ones.
        db("products?select=id,name,kind,unit,weight_grams,price,subscriber_price,is_active&order=sort_order"),
        // Active only: this feeds the manual-entry dropdown, which must match
        // what a customer can choose. The Communities screen does its own,
        // unfiltered read. delivery_days rides along so the date row and the
        // Production window include any day an apartment delivers on.
        db("delivery_areas?select=id,name,is_active,delivery_days&is_active=eq.true&order=sort_order"),
      ]);

      const s = settingsRows?.[0] ?? null;
      setSettings(s);
      const allProducts = productRows ?? [];
      setProducts(allProducts.filter((p) => p.is_active));
      setSampleProduct(
        allProducts.find((p) => !p.is_active && p.weight_grams === SAMPLE_WEIGHT_GRAMS) ??
          null
      );
      setAreas(areaRows ?? []);

      const t = todayISO(s?.timezone ?? "Asia/Kolkata");
      const upcoming = upcomingDeliveryDates(allDeliveryDays(s?.delivery_days, areaRows), t);
      setDate((d) => d ?? upcoming[0] ?? t);
    } catch (e) {
      if (e instanceof SessionExpired) dropToLogin();
      else setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [session, dropToLogin]);

  useEffect(() => {
    loadReference();
  }, [loadReference]);

  /* ------------------------------------------------ orders for the date */

  const loadOrders = useCallback(async () => {
    if (!session || !date) return;
    setLoading(true);
    setError(null);
    try {
      const rows = await db(
        `orders?select=${ORDER_SELECT}&delivery_date=eq.${date}&order=created_at.asc`
      );
      setOrders(rows ?? []);
    } catch (e) {
      if (e instanceof SessionExpired) dropToLogin();
      else setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [session, date, dropToLogin]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  /* ------------------------------------------------ the run, for Production */

  // A separate read: the dashboard shows one chosen date, the production table
  // shows the next six delivery days, so they need different windows.
  const [weekOrders, setWeekOrders] = useState([]);

  // Every weekday anyone is delivered on: the global days plus each active
  // apartment's own days (round 3). Walking only the global days would hide
  // an apartment's extra day — its orders and its milk — from both screens.
  const runDays = useMemo(
    () => allDeliveryDays(settings?.delivery_days, areas),
    [settings?.delivery_days, areas]
  );

  const weekFrom = todayISO(settings?.timezone ?? "Asia/Kolkata");
  const weekDates = useMemo(
    () => nextDeliveryDates(runDays, weekFrom, 6),
    [runDays, weekFrom]
  );

  const loadWeek = useCallback(async () => {
    if (!session || !settings || weekDates.length === 0) return;
    // Bounded by the dates actually being shown rather than a fixed number of
    // calendar days, so the query and the table can never disagree about how
    // far ahead they reach.
    const from = weekDates[0];
    const to = weekDates[weekDates.length - 1];
    try {
      const rows = await db(
        `orders?select=${ORDER_SELECT}&delivery_date=gte.${from}&delivery_date=lte.${to}` +
          `&order=delivery_date.asc,created_at.asc`
      );
      setWeekOrders(rows ?? []);
    } catch (e) {
      if (e instanceof SessionExpired) dropToLogin();
      else setError(e.message);
    }
  }, [session, settings, weekDates, dropToLogin]);

  useEffect(() => {
    loadWeek();
  }, [loadWeek]);

  /* ------------------------------------------------ all orders, all time */

  // Also the Money panel's data source now — see the comment on
  // ALL_ORDERS_SELECT above for why one read serves both.
  const [allOrders, setAllOrders] = useState([]);

  const loadAllOrders = useCallback(async () => {
    if (!session) return;
    try {
      // dbAll, not db: this list feeds the Money panel and the Customers view,
      // whose totals are only true if every order is in it. id.asc makes the
      // order total, which paging needs.
      const rows = await dbAll(
        `orders?select=${ALL_ORDERS_SELECT}&order=delivery_date.desc,created_at.desc,id.asc`
      );
      setAllOrders(rows ?? []);
    } catch (e) {
      if (e instanceof SessionExpired) dropToLogin();
      else setError(e.message);
    }
  }, [session, dropToLogin]);

  useEffect(() => {
    loadAllOrders();
  }, [loadAllOrders]);

  const loadOpenRequests = useCallback(async () => {
    if (!session) return;
    try {
      const rows = await db("day_requests?select=id&handled_at=is.null");
      setOpenRequests((rows ?? []).length);
    } catch (e) {
      // A count on a tab is not worth an error banner across the dashboard;
      // the More tab shows the real error if the read keeps failing.
      if (e instanceof SessionExpired) dropToLogin();
    }
  }, [session, dropToLogin]);

  useEffect(() => {
    loadOpenRequests();
  }, [loadOpenRequests]);

  // Payments made in the app (2026-12-22): Deliver › Payments to check, the
  // badge on the Deliver tab, and "Says paid, check" in the order lists.
  const [payments, setPayments] = useState([]);
  const loadPayments = useCallback(async () => {
    if (!session) return;
    try {
      setPayments((await adminRpc("admin_order_payments")) ?? []);
    } catch (e) {
      if (e instanceof SessionExpired) dropToLogin();
      else setError(e.message);
    }
  }, [session, dropToLogin]);
  useEffect(() => {
    loadPayments();
  }, [loadPayments]);
  const paymentsToCheck = toCheckCount(payments);
  const claimedIds = useMemo(() => claimedOrderIds(payments), [payments]);
  const shownAll = useMemo(() => markSaysPaid(allOrders, claimedIds), [allOrders, claimedIds]);
  const shownDay = useMemo(() => markSaysPaid(orders, claimedIds), [orders, claimedIds]);
  const shownWeek = useMemo(() => markSaysPaid(weekOrders, claimedIds), [weekOrders, claimedIds]);

  // A status or payment change can affect any of these lists, so all are
  // refreshed together rather than leaving one showing a stale badge.
  const reloadAll = useCallback(async () => {
    await Promise.all([loadOrders(), loadWeek(), loadAllOrders(), loadPayments()]);
  }, [loadOrders, loadWeek, loadAllOrders, loadPayments]);

  /* ------------------------------------------------ forecast */

  // Both litres-per-kg and lemons-per-litre are admin-editable rows, never
  // assumed here. See ./forecast.js for the maths and the rounding rule.
  const forecast = useMemo(() => computeForecast(orders, settings), [orders, settings]);

  /* ------------------------------------------------ money */

  // Samples are excluded from revenue and from paneer sold, and reported as
  // their own acquisition figure. See ./payments.js for why that separation is
  // the whole point.

  // The community filter narrows the LIST of order cards below and nothing
  // else. `forecast` above is computed from `orders`, the whole day, and must
  // stay that way: it is the number milk is bought from, and a figure for one
  // apartment would under-buy for the rest.
  const areaOrders = useMemo(
    () => (areaFilter ? orders.filter((o) => areaOf(o) === areaFilter) : orders),
    [orders, areaFilter]
  );
  const unpaidCount = useMemo(() => areaOrders.filter(isOwed).length, [areaOrders]);
  const shownOrders = useMemo(
    () => (unpaidOnly ? areaOrders.filter(isOwed) : areaOrders),
    [areaOrders, unpaidOnly]
  );

  // The picker's options come from the day's own orders, so every community
  // listed has someone on it. The counts follow the Unpaid chip — "how many
  // in this community, given what else I've picked" — and not the community
  // choice itself. The chosen community is always kept in the list, at 0 if
  // the date has none, so flipping to a quiet day doesn't blank the picker.
  const areaFacets = useMemo(() => {
    const tally = new Map();
    for (const o of orders) {
      const n = areaOf(o);
      if (n && !tally.has(n)) tally.set(n, 0);
    }
    if (areaFilter && !tally.has(areaFilter)) tally.set(areaFilter, 0);
    let total = 0;
    for (const o of orders) {
      if (unpaidOnly && !isOwed(o)) continue;
      total += 1;
      const n = areaOf(o);
      if (n) tally.set(n, tally.get(n) + 1);
    }
    return {
      total,
      options: [...tally.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    };
  }, [orders, unpaidOnly, areaFilter]);

  // EditOrder needs ORDER_SELECT's shape (item product_ids, the subscriber
  // flag). Plan's search lists come from the all-orders read, which lacks
  // them, so the row is fetched fresh by id before the form opens.
  const openEdit = useCallback(
    async (order) => {
      setError(null);
      try {
        const rows = await db(`orders?select=${ORDER_SELECT}&id=eq.${order.id}`);
        if (rows?.[0]) setEditingOrder(rows[0]);
        else setError(`${order.reference} could not be found. It may have been deleted.`);
      } catch (e) {
        if (e instanceof SessionExpired) dropToLogin();
        else setError(e.message);
      }
    },
    [dropToLogin]
  );

  /* ------------------------------------------------ render */

  if (!booted) {
    return <div className="ad-boot">Loading…</div>;
  }

  if (!session) {
    return <Login onSignedIn={setSession} />;
  }

  const today = todayISO(settings?.timezone ?? "Asia/Kolkata");
  const dates = upcomingDeliveryDates(runDays, today);

  return (
    <main className="ad has-scanfab">
      <header className="ad-top">
        <div className="ad-brand">
          <span className="ad-mark">Navera</span>
          <span className="ad-tag">Admin</span>
        </div>
        <div className="ad-top-actions">
          {/* Round 2 (2026-12-11): weekly plans, wallet, day requests and
              ratings. In the header, not the tab row: a fifth tab ran 70px off
              a 360px screen (measured), and the four tabs were not to move.
              The badge is the open day-request count. */}
          <button
            type="button"
            className="ad-more"
            aria-pressed={view === "more"}
            aria-label={openRequests > 0 ? `More, ${openRequests} open day requests` : "More"}
            onClick={() => {
              setView("more");
              loadOpenRequests();
            }}
          >
            More
            {openRequests > 0 && (
              <span className="ad-count" aria-hidden="true">
                {openRequests}
              </span>
            )}
          </button>
          <button
            type="button"
            className="ad-signout"
            onClick={async () => {
              await signOut();
              dropToLogin();
            }}
          >
            Sign out
          </button>
        </div>
      </header>

      <nav className="ad-tabs" aria-label="Admin sections">
        {/* Plan replaced the Dashboard and Production tabs (2026-12-12). The
            old screens still open from links at the bottom of Plan, and keep
            the Plan tab lit while they do. */}
        <button
          type="button"
          className="ad-tab"
          aria-pressed={view === "plan" || view === "dashboard" || view === "production"}
          onClick={() => setView("plan")}
        >
          Plan
        </button>
        {/* Plan first, then Deliver: the order the day runs in (2026-12-12). */}
        <button
          type="button"
          className="ad-tab"
          aria-pressed={view === "deliver"}
          onClick={() => {
            setView("deliver");
            loadPayments(); // opening the tab shows the latest payments to check
          }}
        >
          {/* "Deliver & Remind" (2026-12-17): wraps to two lines on a phone;
              the badge stays with it. */}
          <span className="ad-tab-label">Deliver &amp; Remind</span>
          {dueCount > 0 && (
            <span className="ad-tab-badge" aria-label={`${dueCount} reminder${dueCount === 1 ? "" : "s"} due`}>
              {dueCount}
            </span>
          )}
          {paymentsToCheck > 0 && (
            <span
              className="ad-tab-badge is-pay"
              aria-label={`${paymentsToCheck} payment${paymentsToCheck === 1 ? "" : "s"} to check`}
            >
              {paymentsToCheck}
            </span>
          )}
        </button>
        <button
          type="button"
          className="ad-tab"
          aria-pressed={view === "all"}
          onClick={() => setView("all")}
        >
          All Orders
        </button>
        <button
          type="button"
          className="ad-tab"
          aria-pressed={view === "settings"}
          onClick={() => setView("settings")}
        >
          Settings
        </button>
      </nav>

      {view === "settings" ? (
        /* is-narrow: a form is read along its lines, so this tab keeps the
           wide gutter but not the wide column. */
        <div className="ad-wrap is-narrow">
          {error && <div className="ad-err">{error}</div>}
          <Settings
            settings={settings}
            onExpired={dropToLogin}
            // Push the saved row straight back into state so the forecast and
            // the delivery-date row re-derive from it immediately, rather than
            // waiting for a reload to catch up with what was just saved.
            onSaved={setSettings}
          />
          {/* Pack prices and Communities live with the other configuration
              rather than in their own tabs — four-plus tabs do not fit a
              360px handset comfortably. loadReference reloads products too,
              so the manual-entry form picks up a new price immediately. */}
          {settings && <PaySettings settings={settings} onSaved={setSettings} />}
          {settings && <ReferralSettings settings={settings} onSaved={setSettings} />}
          <Products onExpired={dropToLogin} onProductsChanged={loadReference} />
          <Areas
            settings={settings}
            onExpired={dropToLogin}
            onAreasChanged={loadReference}
            // "See everyone on Other" after adding an apartment: Customers, Apartment: Other
            onShowOther={() => {
              setCustomersApartment("other");
              setAllMode("customers");
              setView("all");
            }}
          />
          <Suppliers onExpired={dropToLogin} />
        </div>
      ) : view === "more" ? (
        <div className="ad-wrap">
          <More
            settings={settings}
            today={today}
            areas={areas}
            openRequests={openRequests}
            onRequestsChanged={setOpenRequests}
            onExpired={dropToLogin}
          />
        </div>
      ) : view === "production" ? (
        <div className="ad-wrap">
          <button type="button" className="ad-editlink" onClick={() => setView("plan")}>
            ← Back to Plan
          </button>
          {error && <div className="ad-err">{error}</div>}
          <Production
            orders={weekOrders}
            settings={settings}
            dates={weekDates}
            today={today}
            onChanged={reloadAll}
            onExpired={dropToLogin}
          />
        </div>
      ) : view === "plan" ? (
        <div className="ad-wrap is-narrow">
          {error && <div className="ad-err">{error}</div>}
          {remindersPanel}
          <Plan
            settings={settings}
            today={today}
            weekDates={weekDates}
            weekOrders={shownWeek}
            date={date}
            onDate={setDate}
            dayOrders={shownDay}
            allOrders={shownAll}
            entryOpen={entryOpen || regularsOpen}
            onAdd={() => setEntryOpen(true)}
            onRegulars={() => setRegularsOpen(true)}
            entry={
              regularsOpen ? (
                <Regulars
                  settings={settings}
                  products={products}
                  dates={dates}
                  defaultDate={date}
                  today={today}
                  dayLabel={shortDate}
                  DateField={DateField}
                  onClose={() => setRegularsOpen(false)}
                  onSaved={async (savedDate) => {
                    if (savedDate !== date) setDate(savedDate);
                    await reloadAll();
                  }}
                  onExpired={dropToLogin}
                />
              ) : entryOpen && (
                <ManualEntry
                  settings={settings}
                  products={products}
                  sampleProduct={sampleProduct}
                  areas={areas}
                  dates={dates}
                  defaultDate={date}
                  onClose={() => setEntryOpen(false)}
                  onCreated={async (created) => {
                    if (created.delivery_date !== date) setDate(created.delivery_date);
                    await reloadAll();
                  }}
                  onExpired={dropToLogin}
                />
              )
            }
            onEdit={openEdit}
            onChanged={reloadAll}
            onExpired={dropToLogin}
            onOldView={setView}
          />
        </div>
      ) : view === "deliver" ? (
        <div className="ad-wrap is-narrow">
          {error && <div className="ad-err">{error}</div>}
          {remindersPanel}
          {remindMsg && <p className="ad-rm-msg" role="status">{remindMsg}</p>}
          <PaymentsToCheck payments={payments} onChanged={reloadAll} onExpired={dropToLogin} />
          <Deliver
            orders={shownAll}
            settings={settings}
            today={today}
            onRefresh={reloadAll}
            onExpired={dropToLogin}
            onRemind={setRemindOrder}
            onSettingsSaved={setSettings}
          />
          {remindOrder && (
            <RemindDialog
              order={remindOrder}
              tz={tz}
              today={today}
              createdBy={session?.email}
              onClose={() => setRemindOrder(null)}
              onSaved={async (text) => {
                setRemindOrder(null);
                setRemindMsg(text);
                setTimeout(() => setRemindMsg(null), 8000);
                await loadReminders();
              }}
            />
          )}
        </div>
      ) : view === "all" ? (
        <div className="ad-wrap">
          {error && <div className="ad-err">{error}</div>}
          <div className="ad-filters ad-allswitch" role="group" aria-label="Show">
            <button
              type="button"
              className="ad-filter"
              aria-pressed={allMode === "orders"}
              onClick={() => setAllMode("orders")}
            >
              Orders
            </button>
            <button
              type="button"
              className="ad-filter"
              aria-pressed={allMode === "customers"}
              onClick={() => setAllMode("customers")}
            >
              Customers
            </button>
            <button
              type="button"
              className="ad-filter"
              aria-pressed={allMode === "pnl"}
              onClick={() => setAllMode("pnl")}
            >
              P&amp;L
            </button>
          </div>
          {allMode === "pnl" ? (
            <Pnl orders={allOrders} today={today} onExpired={dropToLogin} />
          ) : allMode === "customers" ? (
            <Customers
              orders={allOrders}
              settings={settings}
              loading={loading}
              onRefresh={reloadAll}
              onExpired={dropToLogin}
              apartment={customersApartment}
              onApartment={setCustomersApartment}
            />
          ) : (
            <AllOrders
              adminEmail={session?.email}
              orders={shownAll}
              settings={settings}
              loading={loading}
              onRefresh={reloadAll}
              onExpired={dropToLogin}
            />
          )}
        </div>
      ) : (
      <div className="ad-wrap">
        <button type="button" className="ad-editlink" onClick={() => setView("plan")}>
          ← Back to Plan
        </button>
        {/* delivery date */}
        <section className="ad-section">
          <h2 className="ad-h">Delivery date</h2>
          <div className="ad-dates">
            {dates.map((iso) => (
              <button
                key={iso}
                type="button"
                className="ad-date"
                aria-pressed={date === iso}
                onClick={() => setDate(iso)}
              >
                <span className="dow">{DOW[parts(iso).getDay()]}</span>
                <span className="dnum">{parts(iso).getDate()}</span>
                <span className="mon">{MON[parts(iso).getMonth()]}</span>
                {iso === today && <span className="tdy">Today</span>}
              </button>
            ))}
          </div>
          <div className="ad-anydate">
            <label htmlFor="anydate">Or any date</label>
            <input
              id="anydate"
              type="date"
              value={date ?? ""}
              onChange={(e) => e.target.value && setDate(e.target.value)}
            />
          </div>
        </section>

        {error && <div className="ad-err">{error}</div>}

        {/* forecast */}
        <section className="ad-forecast">
          <div className="ad-fc-head">
            <h2>Production for {date ? dayName(date) : "—"}</h2>
            <span className="ad-fc-date">{date ? shortDate(date) : ""}</span>
          </div>

          {/* Two shopping numbers, equal weight — this is what gets bought,
              and it is STILL TO MAKE only. Anything already preparing,
              dispatched or delivered has had its milk bought once already;
              counting it again here told Gowri to buy it twice. Whole litres,
              because the shop does not sell 0.2 of one. Both the filter and
              the rounding come from computeForecast, which the production tab
              reads too — the two screens cannot answer differently. */}
          <div className="ad-hero">
            <div className="ad-hero-fig">
              <div className="ad-hero-n">{forecast.milk}</div>
              <div className="ad-hero-l">litres of milk</div>
            </div>
            <div className="ad-hero-fig">
              <div className="ad-hero-n">{forecast.lemons}</div>
              <div className="ad-hero-l">
                lemon{forecast.lemons === 1 ? "" : "s"}
              </div>
            </div>
          </div>
          <div className="ad-hero-sub">
            {forecast.kg.toLocaleString("en-IN", { maximumFractionDigits: 3 })} kg paneer
            {" still to make"}
            {forecast.perKg > 0 && <> · {forecast.perKg} litres per kg</>}
            {forecast.milk > 0 && <> · {forecast.perLitre} lemon per litre, rounded up</>}
          </div>

          {/* Named for what they are. These are the packs left to make, not
              every pack ordered for the day — the footer below carries that. */}
          <div className="ad-fc-grid">
            {forecast.bySize.length === 0 && (
              <div className="ad-fc-empty">
                {forecast.doneCount > 0
                  ? "Nothing left to make for this date."
                  : "No packs ordered for this date yet."}
              </div>
            )}
            {forecast.bySize.map(([grams, count]) => (
              <div className="ad-fc-cell" key={grams}>
                <div className="n">{count}</div>
                <div className="l">
                  {grams}g pack{count === 1 ? "" : "s"} to make
                </div>
              </div>
            ))}
          </div>

          {/* The gross figures, spelled out rather than folded into the
              headline. Without this line a zero above is indistinguishable
              from a day with no orders at all. */}
          <div className="ad-fc-foot">
            {forecast.orderCount} order{forecast.orderCount === 1 ? "" : "s"} ·{" "}
            {forecast.customerCount} customer{forecast.customerCount === 1 ? "" : "s"} ·{" "}
            {forecast.toMakeCount} still to make · {forecast.packs} pack
            {forecast.packs === 1 ? "" : "s"} to make
            {forecast.doneCount > 0 && (
              <>
                {" "}
                · {forecast.doneCount} already preparing or later, not counted
                {forecast.gross.milk > forecast.milk && (
                  <> ({forecast.gross.milk} L for the whole day)</>
                )}
              </>
            )}
            {forecast.cancelled > 0 && (
              <> · {forecast.cancelled} cancelled, not counted</>
            )}
          </div>
        </section>

        {/* manual entry */}
        {entryOpen ? (
          <ManualEntry
            settings={settings}
            products={products}
            sampleProduct={sampleProduct}
            areas={areas}
            dates={dates}
            defaultDate={date}
            onClose={() => setEntryOpen(false)}
            onCreated={async (created) => {
              // Jump to the date the order was actually filed under, so the new
              // row is visible rather than silently landing on another day.
              if (created.delivery_date !== date) setDate(created.delivery_date);
              else await loadOrders();
            }}
            onExpired={dropToLogin}
          />
        ) : (
          <button type="button" className="ad-add" onClick={() => setEntryOpen(true)}>
            + Add a WhatsApp order
          </button>
        )}

        {/* orders */}
        <section className="ad-section">
          <div className="ad-orders-head">
            <h2 className="ad-h">Orders</h2>
            <button type="button" className="ad-refresh" onClick={reloadAll} disabled={loading}>
              {loading ? "Loading…" : "Refresh"}
            </button>
          </div>

          <div className="field ad-orders-community">
            <label htmlFor="dash-community">Community</label>
            <select
              id="dash-community"
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
            >
              <option value="">All communities ({areaFacets.total})</option>
              {areaFacets.options.map(([name, n]) => (
                <option key={name} value={name}>
                  {name} ({n})
                </option>
              ))}
            </select>
          </div>

          {/* Said out loud, because the figures above are the whole day and
              a filtered list under them reads as though they were too. */}
          {areaFilter && (
            <p className="ad-note">
              Showing {areaFilter} only. The production figures above still
              cover every community for the day.
            </p>
          )}

          {/* Samples carry payment_status 'not_applicable', so they correctly
              drop out of the unpaid view: there is nothing to collect. */}
          <div className="ad-filters" role="group" aria-label="Filter orders">
            <button
              type="button"
              className="ad-filter"
              aria-pressed={!unpaidOnly}
              onClick={() => setUnpaidOnly(false)}
            >
              All ({areaOrders.length})
            </button>
            <button
              type="button"
              className="ad-filter"
              aria-pressed={unpaidOnly}
              onClick={() => setUnpaidOnly(true)}
            >
              Unpaid ({unpaidCount})
            </button>
          </div>

          {!loading && orders.length === 0 && (
            <div className="ad-empty">
              No orders for {date ? shortDate(date) : "this date"} yet.
            </div>
          )}

          {/* Outside .ad-orderlist on purpose: this is a message about the
              whole list, not a card in it, so it spans the column rather
              than sitting in the first grid cell. */}
          {!loading && orders.length > 0 && shownOrders.length === 0 && (
            <div className="ad-empty">
              {areaOrders.length === 0
                ? `No orders from ${areaFilter} for ${date ? shortDate(date) : "this date"}.`
                : `Everything${areaFilter ? ` from ${areaFilter}` : ""} for ${
                    date ? shortDate(date) : "this date"
                  } is paid for.`}
            </div>
          )}

          {/* Container only — OrderCard is unchanged. One column on a
              phone, two at lg, three at xl. */}
          <div className="ad-orderlist">
            {shownOrders.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                settings={settings}
                today={today}
                onStatusChanged={reloadAll}
                onExpired={dropToLogin}
                onEdit={setEditingOrder}
              />
            ))}
          </div>
        </section>
      </div>
      )}

      {editingOrder && (
        <EditOrder
          order={editingOrder}
          products={products}
          sampleProduct={sampleProduct}
          settings={settings}
          dates={dates}
          onClose={() => setEditingOrder(null)}
          onSaved={async () => {
            setEditingOrder(null);
            await reloadAll();
          }}
          onExpired={dropToLogin}
        />
      )}
      <PayScanButton />
    </main>
  );
}

/* ================================================== login */

function Login({ onSignedIn }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSignedIn(await signIn(email, password));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <main className="ad-login">
      <form className="ad-login-box" onSubmit={submit}>
        <div className="ad-login-mark">Navera</div>
        <div className="ad-login-sub">Admin</div>

        <div className="field">
          <label htmlFor="em">Email</label>
          <input
            id="em"
            type="email"
            value={email}
            autoComplete="username"
            autoFocus
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="pw">Password</label>
          <input
            id="pw"
            type="password"
            value={password}
            autoComplete="current-password"
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        {error && <div className="ad-err">{error}</div>}

        <button className="cta" disabled={busy || !email.trim() || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}

/* ================================================== date field */

/* The quick-pick buttons only ever list delivery days from today forward —
   upcomingDeliveryDates has no reason to look backward, since a new WhatsApp
   order is normally for tomorrow or the next delivery day. That leaves no way
   to enter an order for a day that has already passed, which is exactly the
   case when Gowri forgot to log one at the time. "A different date" swaps the
   button row for a plain date input with no min/max, so any past or future
   date can be typed in — used here and in EditOrder. */
/* "200g · ₹170", or for a subscriber "200g · ₹165" with the standard price
   beside it so it is clear a different price is being charged. Packs with no
   subscriber price just show their one price. */
function PackLabel({ p, isSubscriber }) {
  const price = unitPrice(p, isSubscriber);
  return (
    <>
      {packSize(p)} · {rupees(price)}
      {isSubscriber && hasSubscriberPrice(p) && (
        <span className="sub">standard {rupees(p.price)}</span>
      )}
    </>
  );
}

function DateField({ dates, value, onChange, label = "Delivery date" }) {
  const [custom, setCustom] = useState(() => Boolean(value) && !dates.includes(value));

  return (
    <>
      <div className="ad-sub">{label}</div>
      {!custom ? (
        <>
          <div className="ad-dates">
            {dates.map((iso) => (
              <button
                key={iso}
                type="button"
                className="ad-date"
                aria-pressed={value === iso}
                onClick={() => onChange(iso)}
              >
                <span className="dow">{DOW[parts(iso).getDay()]}</span>
                <span className="dnum">{parts(iso).getDate()}</span>
                <span className="mon">{MON[parts(iso).getMonth()]}</span>
              </button>
            ))}
          </div>
          <button type="button" className="ad-editlink" onClick={() => setCustom(true)}>
            A different date, including a past one
          </button>
        </>
      ) : (
        <>
          <div className="field">
            <input
              type="date"
              value={value ?? ""}
              onChange={(e) => onChange(e.target.value)}
            />
          </div>
          <button type="button" className="ad-editlink" onClick={() => setCustom(false)}>
            Choose from the usual delivery days instead
          </button>
        </>
      )}
    </>
  );
}

/* ================================================== manual entry */

function ManualEntry({
  settings,
  products,
  sampleProduct,
  areas,
  dates,
  defaultDate,
  onClose,
  onCreated,
  onExpired,
}) {
  const [phone, setPhone] = useState("");
  const [lookup, setLookup] = useState({ state: "idle", customer: null });

  // How this screen is finding the customer right now. 'name' is the default
  // (founder, 2026-12-17: the name is what the team remembers from a WhatsApp
  // message) and every open of the form starts there — this component only
  // mounts while the form is open, and reset() ("Add another") returns to it
  // too. 'phone' (typing the number) and 'apartment' are a tap away. All
  // three converge on the same place: picking a result in name/apartment mode
  // sets `phone`, which the lookup effect below then resolves exactly as if
  // it had been typed.
  const [mode, setMode] = useState("name");

  const [nameQuery, setNameQuery] = useState("");
  const [nameResults, setNameResults] = useState({ state: "idle", rows: [] });

  const [apartmentAreaId, setApartmentAreaId] = useState("");
  const [apartmentFilter, setApartmentFilter] = useState("");
  const [apartmentResults, setApartmentResults] = useState({ state: "idle", rows: [] });

  const [name, setName] = useState("");
  const [areaId, setAreaId] = useState("");
  const [flat, setFlat] = useState("");
  // Individual house (2027-01-01): an area and a full address, no flat.
  const [home, setHome] = useState("apartment");
  const [houseArea, setHouseArea] = useState("");
  const [address, setAddress] = useState("");
  const otherArea = areas.find((a) => isOtherName(a.name));
  const onOther = Boolean(otherArea) && areaId === otherArea.id;
  const [notes, setNotes] = useState("");
  const [addressNote, setAddressNote] = useState("");

  const [qty, setQty] = useState({});
  const [date, setDate] = useState(defaultDate);
  // Last time's packs, filled in when the customer is recognised (2027-01-01).
  // Never over packs already tapped in, and cleared when the number changes so
  // one customer's packs cannot be saved under another.
  const [lastDate, setLastDate] = useState(null);
  const packsTouched = useRef(false);
  const productsRef = useRef(products);
  productsRef.current = products;
  const stepQty = (id, by) => {
    packsTouched.current = true;
    setQty((q) => ({ ...q, [id]: Math.min(50, Math.max(0, (q[id] ?? 0) + by)) }));
  };

  // Whether this customer pays subscriber prices. Seeded from the customer's
  // saved flag when the number is recognised, and written back with the order
  // so it sticks — the same way name and flat are. This tick-box is the ONLY
  // way a customer gets the subscriber price: nothing infers it from an order
  // pattern, and the public order page never offers it.
  const [isSubscriber, setIsSubscriber] = useState(false);

  // 'sale' | 'sample'. A sample is the 100g pack, given away: no money, no
  // choice of pack. The database enforces both (payment_status forced to
  // not_applicable and total to 0), so this control decides what gets typed,
  // never whether the rule holds.
  const [orderType, setOrderType] = useState("sale");
  const [sampleQty, setSampleQty] = useState(1);
  const isSampleEntry = orderType === "sample" && sampleProduct;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  // Orders already on this date for the same person; non-empty opens the
  // "Already added" pop-up.
  const [alreadyAdded, setAlreadyAdded] = useState(null);

  // The speed of this screen lives here: the moment the tenth digit lands we
  // already know whether the other four fields are needed.
  useEffect(() => {
    setQty({});
    setLastDate(null);
    packsTouched.current = false;
    // A mobile number in India starts 6–9, the same rule place_order uses.
    // "0000000000" used to sail through to the new-customer form.
    if (phone.length !== 10 || !/^[6-9]/.test(phone)) {
      setLookup({ state: "idle", customer: null });
      return;
    }

    let cancelled = false;
    setLookup({ state: "searching", customer: null });

    (async () => {
      try {
        const rows = await db(
          `customers?select=id,name,phone,flat,delivery_area_id,is_subscriber,${PLACE_COLUMNS},area:delivery_areas(name)&phone=eq.${phone}&limit=1`
        );
        if (cancelled) return;

        const customer = rows?.[0] ?? null;
        setLookup({ state: customer ? "found" : "new", customer });
        if (customer) {
          setName(customer.name ?? "");
          setAreaId(customer.delivery_area_id ?? "");
          setFlat(customer.flat ?? "");
          setHome(isHouse(customer) ? "house" : "apartment");
          setHouseArea(houseAreaOf(customer));
          setAddress(houseAddress(customer));
          setIsSubscriber(Boolean(customer.is_subscriber));

          // A convenience only: if it can't be read, packs are tapped in as before.
          const last = await db(
            "orders?select=delivery_date,items:order_items(product_id,quantity)" +
              `&customer_id=eq.${customer.id}&order_type=eq.sale&status=neq.cancelled` +
              "&order=delivery_date.desc,created_at.desc&limit=1"
          ).catch(() => null);
          if (cancelled || packsTouched.current || !last?.[0]) return;
          const packs = packsFrom(last[0].items, productsRef.current);
          if (!hasPacks(packs)) return;
          setQty(packs);
          setLastDate(last[0].delivery_date);
        }
      } catch (e) {
        if (cancelled) return;
        if (e instanceof SessionExpired) onExpired();
        else setLookup({ state: "error", customer: null });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [phone, onExpired]);

  // Name search: debounced, since it runs on every keystroke rather than
  // waiting for a fixed-length value the way the phone field does.
  useEffect(() => {
    if (mode !== "name") return;
    const q = nameQuery.trim();
    if (q.length < 2) {
      setNameResults({ state: "idle", rows: [] });
      return;
    }

    setNameResults({ state: "searching", rows: [] });
    const timer = setTimeout(async () => {
      try {
        const rows = await db(
          `customers?select=id,name,phone,flat,delivery_area_id,${PLACE_COLUMNS},area:delivery_areas(name)` +
            `&name=ilike.${encodeURIComponent(`*${q}*`)}&order=name&limit=20`
        );
        setNameResults({ state: rows?.length ? "found" : "empty", rows: rows ?? [] });
      } catch (e) {
        if (e instanceof SessionExpired) onExpired();
        else setNameResults({ state: "error", rows: [] });
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [mode, nameQuery, onExpired]);

  // Apartment search: everyone in the chosen community, fetched once per
  // community rather than per keystroke — communities here run to a few dozen
  // customers at most, so the optional filter below runs client-side against
  // this list instead of round-tripping again.
  useEffect(() => {
    if (mode !== "apartment" || !apartmentAreaId) {
      setApartmentResults({ state: "idle", rows: [] });
      return;
    }

    let cancelled = false;
    setApartmentResults({ state: "searching", rows: [] });

    (async () => {
      try {
        const rows = await db(
          `customers?select=id,name,phone,flat,delivery_area_id,${PLACE_COLUMNS}&delivery_area_id=eq.${apartmentAreaId}&order=flat&limit=200`
        );
        if (cancelled) return;
        setApartmentResults({ state: rows?.length ? "found" : "empty", rows: rows ?? [] });
      } catch (e) {
        if (cancelled) return;
        if (e instanceof SessionExpired) onExpired();
        else setApartmentResults({ state: "error", rows: [] });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [mode, apartmentAreaId, onExpired]);

  const filteredApartmentRows = useMemo(() => {
    const q = apartmentFilter.trim().toLowerCase();
    if (!q) return apartmentResults.rows;
    return apartmentResults.rows.filter(
      (c) => c.name.toLowerCase().includes(q) || [c.flat, c.other_area_name, c.address_line].some((v) => (v ?? "").toLowerCase().includes(q))
    );
  }, [apartmentResults.rows, apartmentFilter]);

  // Picking a result in name/apartment mode hands off to the exact same path
  // as typing the number: setting `phone` re-triggers the lookup effect
  // above, which re-fetches this same customer (phone is unique) and
  // populates name/area/flat. One request more than strictly necessary, but
  // it means there is only one place that turns a phone number into a known
  // customer, so Change details / packs / submit all keep working unchanged.
  function selectCustomer(customer) {
    setMode("phone");
    setPhone(customer.phone);
  }

  const lines = useMemo(() => {
    // A sample is always the 100g pack and nothing else. unit_price stays the
    // list price even though nothing is charged: it is what the paneer would
    // have sold for, which is the acquisition cost the dashboard reports.
    if (isSampleEntry) {
      return [
        {
          product_id: sampleProduct.id,
          quantity: sampleQty,
          unit_price: Number(sampleProduct.price),
          weight_grams: sampleProduct.weight_grams,
        },
      ];
    }
    return products
      .filter((p) => (qty[p.id] ?? 0) > 0)
      .map((p) => ({
        product_id: p.id,
        quantity: qty[p.id],
        // Priced from the products table, never from anything typed in. The
        // subscriber price applies only while the tick-box is on.
        unit_price: unitPrice(p, isSubscriber),
        weight_grams: p.weight_grams,
      }));
  }, [products, qty, isSampleEntry, sampleProduct, sampleQty, isSubscriber]);

  // What the paneer is worth at list price. For a sale it is what gets
  // collected; for a sample it is recorded and then charged at zero.
  const subtotal = lines.reduce((sum, l) => sum + l.unit_price * l.quantity, 0);
  const deliveryCharge = isSampleEntry ? 0 : Number(settings?.delivery_charge ?? 0);
  const total = isSampleEntry ? 0 : subtotal + deliveryCharge;

  const known = lookup.state === "found";
  const ready =
    /^[6-9]\d{9}$/.test(phone) &&
    (known || lookup.state === "new") &&
    name.trim() &&
    (home === "house" ? otherArea && houseArea.trim() : areaId && flat.trim()) &&
    lines.length > 0 &&
    date &&
    (orderType === "sale" || Boolean(sampleProduct));

  // Save goes through here first. The date's orders are read fresh, so one
  // added a minute ago on another phone is seen too, and nothing at all is
  // written until the check has passed or "Yes, add again" is tapped.
  async function checkThenSave() {
    setBusy(true);
    setError(null);
    let found;

    try {
      const rows = await db(
        `orders?select=${DUPLICATE_SELECT}&delivery_date=eq.${date}` +
          "&status=neq.cancelled&order=created_at.asc"
      );
      found = findAlreadyAdded(rows, { phone, name });
    } catch (e) {
      setBusy(false);
      if (e instanceof SessionExpired) onExpired();
      else {
        setError(
          "Couldn't check whether this order is already added, so nothing was saved. Please try again."
        );
      }
      return;
    }

    if (found.length > 0) {
      setAlreadyAdded(found);
      setBusy(false);
      return;
    }
    await submit();
  }

  async function submit() {
    setAlreadyAdded(null);
    setBusy(true);
    setError(null);
    let orderId = null;

    try {
      // 1 — customer. Writing the form values back on every order means a
      // corrected flat number or a move to another block sticks.
      let customerId = lookup.customer?.id ?? null;
      const details = {
        name: name.trim(),
        is_subscriber: isSubscriber,
        ...(home === "house"
          ? houseFields({ otherAreaId: otherArea.id, area: houseArea, address, areas })
          : apartmentFields({ areaId, flat, onOther })),
      };

      if (customerId) {
        await db(`customers?id=eq.${customerId}`, {
          method: "PATCH",
          body: details,
          prefer: "return=minimal",
        });
      } else {
        const created = await db("customers", {
          method: "POST",
          body: { phone, ...details },
          prefer: "return=representation",
        });
        customerId = created?.[0]?.id;
        if (!customerId) throw new Error("Could not save the customer. Please try again.");
      }

      // 2 — order. source='whatsapp' is the entire point of this screen: these
      // orders were previously invisible to the milk forecast.
      const orderRows = await db("orders", {
        method: "POST",
        body: {
          customer_id: customerId,
          delivery_date: date,
          source: "whatsapp",
          subtotal,
          delivery_charge: deliveryCharge,
          total,
          notes: notes.trim() || null,
          // The sample rule is sent as well as enforced. The database forces
          // payment_status and total for a sample regardless of what arrives
          // here (orders_payment_normalise), so this is the honest value
          // rather than the guarantee — the guarantee is in Postgres.
          order_type: isSampleEntry ? "sample" : "sale",
          payment_status: isSampleEntry ? "not_applicable" : "pending",
          // time_preference is deliberately not sent — the column is nullable
          // and defaults to null. See the note by the removed control above.
          address_note: addressNote.trim() || null,
        },
        prefer: "return=representation",
      });

      const order = orderRows?.[0];
      if (!order?.id) throw new Error("Could not save the order. Please try again.");
      orderId = order.id;

      // 3 — items, in one request.
      await db("order_items", {
        method: "POST",
        body: lines.map((l) => ({ order_id: order.id, ...l })),
        prefer: "return=minimal",
      });

      setDone(order);
      await onCreated(order);
    } catch (e) {
      if (e instanceof SessionExpired) {
        onExpired();
        return;
      }
      // An order with no items would quietly under-count the milk, which is
      // worse than no order at all. Roll it back rather than leave it.
      if (orderId) {
        await db(`orders?id=eq.${orderId}`, { method: "DELETE", prefer: "return=minimal" }).catch(
          () => {}
        );
        setError("The packs didn't save, so the order was rolled back. Please try again.");
      } else {
        setError(e.message);
      }
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setPhone("");
    setLookup({ state: "idle", customer: null });
    setMode("name");
    setNameQuery("");
    setNameResults({ state: "idle", rows: [] });
    setApartmentAreaId("");
    setApartmentFilter("");
    setApartmentResults({ state: "idle", rows: [] });
    setName("");
    setAreaId("");
    setFlat("");
    setHome("apartment");
    setHouseArea("");
    setAddress("");
    setNotes("");
    setAddressNote("");
    setQty({});
    setIsSubscriber(false);
    setOrderType("sale");
    setSampleQty(1);
    setDone(null);
    setError(null);
  }

  if (done) {
    return (
      <section className="ad-entry">
        <div className="ad-entry-done">
          <div className="tick">✓</div>
          <div className="ref">{done.reference}</div>
          <p>
            {done.order_type === "sample" ? (
              <>
                Sample saved for {shortDate(done.delivery_date)} — nothing to
                collect. It still counts toward the milk.
              </>
            ) : (
              <>
                Saved for {shortDate(done.delivery_date)} — {rupees(done.total)} on
                delivery.
              </>
            )}
          </p>
          <div className="ad-entry-actions">
            <button type="button" className="cta" onClick={reset}>
              Add another
            </button>
            <button type="button" className="ad-ghost" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="ad-entry">
      <div className="ad-entry-head">
        <h2>{isSampleEntry ? "Sample" : "WhatsApp order"}</h2>
        <button type="button" className="ad-close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>

      {/* Chosen first, because it changes what the rest of the form asks for:
          a sample has one pack size and no money. */}
      <div className="ad-typeswitch" role="group" aria-label="What is this order?">
        <button
          type="button"
          className="ad-type"
          aria-pressed={orderType === "sale"}
          onClick={() => setOrderType("sale")}
        >
          Sale
        </button>
        <button
          type="button"
          className="ad-type"
          aria-pressed={orderType === "sample"}
          disabled={!sampleProduct}
          onClick={() => setOrderType("sample")}
        >
          Sample
        </button>
      </div>

      {orderType === "sample" && !sampleProduct && (
        <div className="ad-err">
          The {SAMPLE_WEIGHT_GRAMS}g sample pack isn&apos;t in the products
          table, so a sample can&apos;t be recorded. Add it as an inactive
          product first.
        </div>
      )}

      {/* How to find the customer. Name is the default and its search box
          takes the cursor on open (autoFocus below), because an order
          arriving by WhatsApp is remembered by the person, not the digits.
          Phone and Apartment work exactly as before when tapped. */}
      <div className="ad-typeswitch" role="group" aria-label="Find the customer by">
        <button
          type="button"
          className="ad-type"
          aria-pressed={mode === "phone"}
          onClick={() => setMode("phone")}
        >
          Phone
        </button>
        <button
          type="button"
          className="ad-type"
          aria-pressed={mode === "name"}
          onClick={() => setMode("name")}
        >
          Name
        </button>
        <button
          type="button"
          className="ad-type"
          aria-pressed={mode === "apartment"}
          onClick={() => setMode("apartment")}
        >
          Apartment
        </button>
      </div>

      {mode === "phone" && (
        <>
          <div className="field">
            <label htmlFor="mp">Their number</label>
            <input
              id="mp"
              value={phone}
              inputMode="numeric"
              autoFocus
              maxLength={10}
              placeholder="10 digits"
              onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
            />
          </div>

          {phone.length === 10 && !/^[6-9]/.test(phone) && (
            <div className="ad-err" role="alert">That doesn&apos;t look like a mobile number. It should start with 6, 7, 8 or 9.</div>
          )}
          {lookup.state === "searching" && <div className="ad-lookup">Looking up…</div>}

          {lookup.state === "error" && (
            <div className="ad-err">
              Couldn&apos;t check that number. Fill the details in below and it will still save.
            </div>
          )}

          {known && (
            <div className="ad-known">
              <strong>{lookup.customer.name}</strong>
              <span>
                {whereText({
                  flat: home === "house" ? null : flat,
                  area: home === "house" ? null : areas.find((a) => a.id === areaId),
                  home_type: home === "house" ? "house" : null,
                  other_area_name: houseArea,
                  address_line: address,
                })}
              </span>
              <button type="button" className="ad-editlink" onClick={() => setLookup({ ...lookup, state: "new" })}>
                Change details
              </button>
            </div>
          )}

          {/* Four extra fields, and only for someone we haven't served before. */}
          {(lookup.state === "new" || lookup.state === "error") && (
            <>
              <div className="field">
                <label htmlFor="mn">Name</label>
                <input id="mn" value={name} onChange={(e) => setName(e.target.value)} />
              </div>

              <HomeSwitch value={home} onChange={setHome} disabled={!otherArea} />

              {home === "house" ? (
                <HouseFields area={houseArea} address={address} onArea={setHouseArea} onAddress={setAddress} />
              ) : (
                <>
                  <div className="field">
                    <label htmlFor="ma">Community</label>
                    <select id="ma" value={areaId} onChange={(e) => setAreaId(e.target.value)}>
                      <option value="">Choose community</option>
                      {areas.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor="mf">Flat / block</label>
                    <input
                      id="mf"
                      value={flat}
                      placeholder="e.g. B-302"
                      onChange={(e) => setFlat(e.target.value)}
                    />
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}

      {mode === "name" && (
        <>
          <div className="field">
            <label htmlFor="ns">Search by name</label>
            <input
              id="ns"
              value={nameQuery}
              autoFocus
              placeholder="e.g. Kishore"
              onChange={(e) => setNameQuery(e.target.value)}
            />
          </div>

          {nameResults.state === "searching" && <div className="ad-lookup">Searching…</div>}

          {nameResults.state === "error" && (
            <div className="ad-err">Couldn&apos;t search right now. Try again, or switch to phone.</div>
          )}

          {nameResults.state === "empty" && (
            <div className="ad-lookup">No one matches &quot;{nameQuery.trim()}&quot;.</div>
          )}

          {nameResults.rows.length > 0 && (
            <div className="ad-results">
              {nameResults.rows.map((c) => (
                <button type="button" key={c.id} className="ad-result" onClick={() => selectCustomer(c)}>
                  <strong>{c.name}</strong>
                  <span>
                    {whereText(c)} · {c.phone}
                  </span>
                </button>
              ))}
            </div>
          )}

          <button type="button" className="ad-editlink" onClick={() => setMode("phone")}>
            Can&apos;t find them? Enter their number instead
          </button>
        </>
      )}

      {mode === "apartment" && (
        <>
          <div className="field">
            <label htmlFor="aa">Community</label>
            <select
              id="aa"
              value={apartmentAreaId}
              autoFocus
              onChange={(e) => {
                setApartmentAreaId(e.target.value);
                setApartmentFilter("");
              }}
            >
              <option value="">Choose community</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {isOtherName(a.name) ? "Individual houses and Other" : a.name}
                </option>
              ))}
            </select>
          </div>

          {apartmentAreaId && (
            <div className="field">
              <label htmlFor="af">Filter by name or flat</label>
              <input
                id="af"
                value={apartmentFilter}
                placeholder="Optional"
                onChange={(e) => setApartmentFilter(e.target.value)}
              />
            </div>
          )}

          {apartmentResults.state === "searching" && <div className="ad-lookup">Loading residents…</div>}

          {apartmentResults.state === "error" && (
            <div className="ad-err">Couldn&apos;t load that community. Try again, or switch to phone.</div>
          )}

          {apartmentResults.state === "empty" && (
            <div className="ad-lookup">No customers on file for this community yet.</div>
          )}

          {apartmentResults.state === "found" && filteredApartmentRows.length === 0 && (
            <div className="ad-lookup">
              No one in this community matches &quot;{apartmentFilter.trim()}&quot;.
            </div>
          )}

          {filteredApartmentRows.length > 0 && (
            <div className="ad-results">
              {filteredApartmentRows.map((c) => (
                <button type="button" key={c.id} className="ad-result" onClick={() => selectCustomer(c)}>
                  <strong>{c.name}</strong>
                  <span>
                    {(c.home_type === "house" ? [placeOf(c), homeOf(c)].filter(Boolean).join(" · ") : c.flat) || "—"} · {c.phone}
                  </span>
                </button>
              ))}
            </div>
          )}

          <button type="button" className="ad-editlink" onClick={() => setMode("phone")}>
            Can&apos;t find them? Enter their number instead
          </button>
        </>
      )}

      {phone.length === 10 && (
        <>
          <div className="ad-sub">{isSampleEntry ? "Sample packs" : "Packs"}</div>

          {!isSampleEntry && (
            <label className="ad-subbox">
              <input
                type="checkbox"
                checked={isSubscriber}
                onChange={(e) => setIsSubscriber(e.target.checked)}
              />
              <span>Subscriber — charge subscriber prices</span>
            </label>
          )}

          {isSampleEntry && (
            <>
              <div className="qty">
                <span className="lbl">
                  {sampleProduct.weight_grams}g · free
                  <span className="sub">
                    worth {rupees(Number(sampleProduct.price) * sampleQty)}
                  </span>
                </span>
                <div className="ctrls">
                  <button
                    type="button"
                    aria-label={`One less ${sampleProduct.weight_grams}g sample`}
                    onClick={() => setSampleQty((n) => Math.max(1, n - 1))}
                  >
                    −
                  </button>
                  <span className="n">{sampleQty}</span>
                  <button
                    type="button"
                    aria-label={`One more ${sampleProduct.weight_grams}g sample`}
                    onClick={() => setSampleQty((n) => Math.min(50, n + 1))}
                  >
                    +
                  </button>
                </div>
              </div>
              <p className="ad-note">
                Samples are {SAMPLE_WEIGHT_GRAMS}g and always free. They still
                use milk, so they count in the forecast — and their value is
                tracked separately as an acquisition cost, never as revenue.
              </p>
            </>
          )}

          {!isSampleEntry && lastDate && (
            <p className="ad-note ad-lastpacks">
              Filled in from their last order, {shortDate(lastDate)}. Change if needed.
            </p>
          )}

          {!isSampleEntry &&
            products.map((p) => (
              <div className="qty" key={p.id}>
                <span className="lbl">
                  <PackLabel p={p} isSubscriber={isSubscriber} />
                </span>
                <div className="ctrls">
                  <button
                    type="button"
                    aria-label={`One less ${p.weight_grams}g pack`}
                    onClick={() => stepQty(p.id, -1)}
                  >
                    −
                  </button>
                  <span className="n">{qty[p.id] ?? 0}</span>
                  <button
                    type="button"
                    aria-label={`One more ${p.weight_grams}g pack`}
                    onClick={() => stepQty(p.id, 1)}
                  >
                    +
                  </button>
                </div>
              </div>
            ))}

          <DateField dates={dates} value={date} onChange={setDate} />

          {/* The Morning / Evening / No preference control was removed on
              2026-08-16. It was the last thing writing orders.time_preference,
              and the card stopped displaying it when the badge went — so
              anything typed here landed in a column nobody could see. A field
              that silently discards what you tell it is worse than no field.
              The column and place_order's p_time_preference both remain. */}

          <div className="field" style={{ marginTop: 14 }}>
            <label htmlFor="maddr">Anything to help find them? (optional)</label>
            <input
              id="maddr"
              value={addressNote}
              maxLength={200}
              placeholder="e.g. near the side gate"
              onChange={(e) => setAddressNote(e.target.value)}
            />
          </div>

          <div className="field" style={{ marginTop: 12 }}>
            <label htmlFor="mnotes">Note (optional)</label>
            <input
              id="mnotes"
              value={notes}
              placeholder="Anything they asked for"
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <div className={`ad-entry-total${isSampleEntry ? " is-sample" : ""}`}>
            <span>{isSampleEntry ? "Sample — nothing to collect" : "To collect on delivery"}</span>
            <strong>{rupees(total)}</strong>
          </div>
        </>
      )}

      {error && <div className="ad-err">{error}</div>}

      <button className="cta" disabled={!ready || busy} onClick={checkThenSave}>
        {busy ? "Saving…" : isSampleEntry ? "Save sample" : "Save WhatsApp order"}
      </button>

      {alreadyAdded && (
        <AlreadyAddedDialog
          found={alreadyAdded}
          name={name.trim()}
          date={date}
          timezone={settings?.timezone ?? "Asia/Kolkata"}
          onAdd={submit}
          onCancel={() => setAlreadyAdded(null)}
        />
      )}

      <p className="ad-note">
        Saved so it counts toward the milk forecast — a sample uses milk like
        any other batch. The 6 PM cutoff isn&apos;t applied here; the order
        already reached you.
      </p>
    </section>
  );
}

/* ================================================== already added */

// "12:39 pm, Thu 3 Dec": when the order on file was keyed in, which is usually
// what tells a double entry apart from a genuine second order.
function addedAt(ts, timezone) {
  let time = "";
  try {
    time = new Intl.DateTimeFormat("en-IN", {
      timeZone: timezone,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(ts));
  } catch {
    // An unknown timezone name: the date alone is still worth showing.
  }
  const day = dayDate(isoInZone(ts, timezone));
  return time ? `${time}, ${day}` : day;
}

/* A native <dialog> opened with showModal(): the page behind can't be tapped,
   focus stays inside, and Esc means "No". The safe answer is the main button
   and has the focus, so a stray tap or Enter never adds a second order. */
function AlreadyAddedDialog({ found, name, date, timezone, onAdd, onCancel }) {
  const ref = useRef(null);
  const noRef = useRef(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    noRef.current?.focus();
  }, []);

  const samePhone = found.some((f) => f.samePhone);

  return (
    <dialog
      ref={ref}
      className="ad-dup"
      aria-labelledby="ad-dup-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <h2 id="ad-dup-title">{samePhone ? "Already added" : "Same name already added"}</h2>
      <p>
        {samePhone ? (
          <>
            <strong>{name}</strong> already has an order for {shortDate(date)}.
          </>
        ) : (
          <>
            There is already an order for <strong>{name}</strong> on {shortDate(date)}, under a
            different number. Please check the flat and number.
          </>
        )}
      </p>

      <ul className="ad-dup-list">
        {found.map(({ order }) => (
          <li key={order.id}>
            <strong>
              {order.reference} · {packLine(order.items) || "no packs"}
              {isSample(order) ? " · Sample" : ""}
            </strong>
            <span>
              {order.customer?.name} · {homeOf(order.customer) || "—"} · {order.customer?.phone}
            </span>
            <span>
              {STATUS_LABEL[order.status] ?? order.status}
              {!isSample(order) &&
                ` · ${rupees(order.total)} ${isPending(order) ? "unpaid" : "paid"}`}
              {` · added ${addedAt(order.created_at, timezone)}`}
            </span>
          </li>
        ))}
      </ul>

      <p>Do you want to add another order?</p>

      <button type="button" ref={noRef} className="cta" onClick={onCancel}>
        No, don&apos;t add
      </button>
      <button type="button" className="ad-ghost ad-dup-add" onClick={onAdd}>
        Yes, add again
      </button>
    </dialog>
  );
}

/* ================================================== order card */

/* The card carries two independent axes, and keeping them apart is the whole
   design:

     STATUS   where the order has got to. One row, one write. Advancing or
              stepping back is the ONLY thing on this card that touches
              orders.status.
     PAYMENT  whether the money has arrived. One row, one write, and the ONLY
              thing on this card that touches orders.payment_status. It never
              moves a status: a delivered order can be unpaid and a paid one
              can still be sitting in the kitchen.
     MESSAGE  what gets said to the customer. One WhatsApp button opening a
              short menu. It never writes anything.

   They used to be tangled: Back/Preparing changed status, Confirm sent a
   message, and Dispatch quietly did both. Five controls, one of them doing two
   unrelated jobs — which is exactly what made it unpredictable in testing.
   Dispatch no longer writes status.

   Advancing the status OFFERS the matching message and never sends it. §20 and
   §21 both put a human in that loop deliberately: Gowri taps, reviews, sends. */
function OrderCard({ order, settings, today, onStatusChanged, onExpired, onEdit }) {
  const customer = order.customer ?? {};
  const waNumber = customer.phone ? `91${customer.phone}` : null;
  const firstName = (customer.name ?? "").trim().split(" ")[0] || "there";
  const timezone = settings?.timezone ?? "Asia/Kolkata";

  const [error, setError] = useState(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  // a cancelled order paid by UPI or cash may already have been refunded by hand: Restore asks first
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // What the last cancel did with money, said once on this card.
  const [notice, setNotice] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [payBusy, setPayBusy] = useState(false);
  // Marking paid asks how, because "paid" without a method is the thing that
  // makes a cash book impossible to reconcile later.
  const [askMethod, setAskMethod] = useState(false);
  // Which message the last status change suggests. A suggestion only — it is
  // cleared by sending or by dismissing, and nothing sends on its own.
  const [offer, setOffer] = useState(null);

  // Every transition is a deliberate tap. Nothing advances on a timer or at
  // the cutoff.
  function setStatus(to) {
    setStatusBusy(true);
    setError(null);
    db(`orders?id=eq.${order.id}`, {
      method: "PATCH",
      body: { status: to },
      prefer: "return=minimal",
    })
      .then(() => {
        // The status we just wrote, not order.status. The prop only catches up
        // after onStatusChanged's reload comes back, so reading it here would
        // caption the offer with the status we just left.
        setOffer(MESSAGE_FOR_STATUS[to] ? { to, key: MESSAGE_FOR_STATUS[to] } : null);
        onStatusChanged?.();
      })
      .catch((e) => {
        if (e instanceof SessionExpired) onExpired();
        else setError(e.message);
      })
      .finally(() => {
        setStatusBusy(false);
        setConfirmCancel(false);
      });
  }

  // Cancel keeps the order (decision 2026-12-11, replacing 2026-11-03's
  // "cancel deletes for good"). It goes through admin_cancel_order, because
  // wallet money can only move through the database: the order is marked
  // cancelled, a wallet hold is released, and money already paid from the
  // wallet is refunded to the customer's wallet. Money paid by UPI or cash
  // comes back as refund_due and is returned by hand (2026-12-22).
  function cancelOrder() {
    const wasHeld = isWalletHeld(order);
    setStatusBusy(true);
    setError(null);
    adminRpc("admin_cancel_order", { p_order_id: order.id })
      .then((r) => {
        const said = cancelledMessage(r, order, wasHeld);
        setNotice(said === "Cancelled." ? null : said);
        setOffer(null);
        onStatusChanged?.();
      })
      .catch((e) => {
        if (e instanceof SessionExpired) onExpired();
        else setError(e.message);
      })
      .finally(() => {
        setStatusBusy(false);
        setConfirmCancel(false);
      });
  }

  // Delete for good: unpaid orders only, and the database has the last word —
  // admin_delete_order refuses anything with a payment record, and its message
  // is shown as written.
  function deleteOrder() {
    setStatusBusy(true);
    setError(null);
    adminRpc("admin_delete_order", { p_order_id: order.id })
      .then(() => onStatusChanged?.())
      .catch((e) => {
        if (e instanceof SessionExpired) onExpired();
        else setError(e.message);
      })
      .finally(() => {
        setStatusBusy(false);
        setConfirmDelete(false);
      });
  }

  // Restore: back to confirmed, before the cutoff only. A wallet order takes
  // its hold back, so the wallet is checked first; if it no longer covers the
  // order it comes back marked short instead (see restoreWrite).
  async function restoreOrder() {
    setStatusBusy(true);
    setError(null);
    try {
      let available = 0;
      if (order.payment_choice === "wallet" && !order.wallet_short) {
        const w = await adminRpc("admin_wallet_summary", { p_customer_id: customer.id });
        available = (Number(w?.balance) || 0) - (Number(w?.reserved) || 0);
      }
      await db(`orders?id=eq.${order.id}&status=eq.cancelled`, {
        method: "PATCH",
        body: restoreWrite(order, available),
        prefer: "return=minimal",
      });
      setNotice(null);
      onStatusChanged?.();
    } catch (e) {
      if (e instanceof SessionExpired) onExpired();
      else setError(e.message);
    } finally {
      setStatusBusy(false);
      setConfirmRestore(false);
    }
  }

  /* Payment. Writes orders.payment_status and orders.payment_method only —
     never orders.status, and never the other way round. paid_at is stamped by
     the database trigger, and cleared by it on an undo, so the age of an
     unpaid order is measured against a clock nobody can set from a browser. */
  function setPayment(status, method) {
    setPayBusy(true);
    setError(null);
    db(`orders?id=eq.${order.id}`, {
      method: "PATCH",
      body: { payment_status: status, payment_method: method ?? null },
      prefer: "return=minimal",
    })
      .then(() => onStatusChanged?.())
      .catch((e) => {
        if (e instanceof SessionExpired) onExpired();
        else setError(e.message);
      })
      .finally(() => {
        setPayBusy(false);
        setAskMethod(false);
      });
  }

  const sample = isSample(order);
  const waiting = pendingDays(order, today);
  const walletPaid = isWalletPaid(order);
  const walletHeld = isWalletHeld(order);
  const walletShort = isWalletShort(order);
  const refund = order.status === "cancelled" ? refundOnCancel(order) : 0;
  const refundDue = refundDueNote(order);
  const restore = restoreCheck(order, settings, nowInZone(timezone));
  const deletable = canDelete(order);

  const forward = nextStatus(order.status);
  const back = prevStatus(order.status);

  const link = (text) =>
    `https://wa.me/${waNumber}?text=${encodeURIComponent(text)}`;

  // "1 × 500g, 2 × 200g" — same phrasing the customer sees on their
  // confirmation, so the card, the WhatsApp message and their screen all read
  // the same way and there is nothing to translate between them.
  const packs = (order.items ?? [])
    .slice()
    .sort((a, b) => b.weight_grams - a.weight_grams)
    .map((i) => `${i.quantity} × ${i.weight_grams}g`)
    .join(", ");

  // These templates no longer quote settings.delivery_window, and no longer say
  // "morning" either. The business stopped promising a delivery time, and a
  // pre-filled one would put that promise straight back — just over WhatsApp
  // instead of the site. Confirm opens the time conversation, echoing the
  // customer's own stated preference so the founder isn't retyping it.
  const prefEcho = order.time_preference
    ? ` You asked for ${order.time_preference} delivery — we'll aim for that.`
    : "";

  // Every message carries the whole order, not just its number: the customer
  // should not have to go and look up what NAV-002 was.
  const packEcho = packs ? ` — ${packs}` : "";

  // "₹X to pay on delivery", unless it is already paid or the wallet covers it.
  const payLine = paymentSentence(order, rupees);

  const messages = {
    confirm: {
      label: "Confirm",
      hint: "the order is accepted",
      text:
        `Hi ${firstName}, this is Navera. Your order ${order.reference} is confirmed for ` +
        `${shortDate(order.delivery_date)}${packEcho}. ` +
        `${payLine}${prefEcho} ` +
        `I'll confirm the delivery time with you closer to the day. Thank you!`,
    },
    // §21 — prepared the evening before. It commits to a day and to tonight's
    // batch, never to a delivery time.
    reminder: {
      label: "Reminder",
      hint: "we're making it tonight",
      text:
        `Hi ${firstName}, this is Navera. Your paneer${packEcho} is being made fresh ` +
        `tonight for ${shortDate(order.delivery_date)}. ` +
        `${payLine}`,
    },
    dispatch: {
      label: "Dispatch",
      hint: "it's on its way",
      text:
        `Hi ${firstName}, your Navera order ${order.reference} is packed and on its way` +
        `${packEcho}. ${payLine}`,
    },
    // §27 — asked after delivery, and asked as a person rather than a form.
    feedback: {
      label: "Feedback",
      hint: "how was it?",
      text:
        `Hi ${firstName}, hope the paneer was good. If anything wasn't right, ` +
        `tell me and I'll put it right next time. — Navera`,
    },
  };

  // The smaller, separate action. Two steps, says plainly there is no undo,
  // and shows the database's own message if it refuses.
  function renderDelete() {
    return confirmDelete ? (
      <div className="ad-confirm" role="alert">
        <span>
          Delete {order.reference} for good? It is removed from the records
          and can&apos;t be restored.
        </span>
        <div className="ad-confirm-actions">
          <button
            type="button"
            className="ad-step is-danger"
            disabled={statusBusy}
            onClick={deleteOrder}
          >
            {statusBusy ? "Deleting…" : "Yes, delete for good"}
          </button>
          <button type="button" className="ad-step" onClick={() => setConfirmDelete(false)}>
            Keep it
          </button>
        </div>
      </div>
    ) : (
      <button
        type="button"
        className="ad-cancel-link ad-delete-link"
        onClick={() => {
          setConfirmCancel(false);
          setConfirmDelete(true);
        }}
      >
        Delete for good
      </button>
    );
  }

  // Every one of these is a plain anchor to wa.me and nothing more. WhatsApp
  // opens with the text prefilled and still needs its own Send pressed, so no
  // message ever leaves without a human reading it first.
  const MENU = ["confirm", "dispatch", "reminder", "feedback"];

  return (
    <article
      className={
        "ad-order" +
        (order.status === "cancelled" ? " is-cancelled" : "") +
        (sample ? " is-sample" : "")
      }
    >
      <div className="ad-order-top">
        <div>
          <div className="ad-order-name">{customer.name ?? "Unknown"}</div>
          <div className="ad-order-where">
            {whereText(customer)}
          </div>
        </div>
        <div className="ad-order-meta">
          <span className="ad-ref">{order.reference}</span>
          <span className={`ad-src src-${order.source}`}>
            {SOURCE_LABEL[order.source] ?? order.source}
          </span>
          {/* A sample is marked on the card itself as well as by the tint,
              so it is never colour alone that says this one was free. */}
          {sample && <span className="ad-sample-tag">Sample</span>}
          {order.payment_choice && !sample && (
            <span className={`ad-paychoice pc-${order.payment_choice}`}>
              {PAYMENT_CHOICE_LABEL[order.payment_choice] ?? order.payment_choice}
            </span>
          )}
          {walletShort && (
            <span className="ad-short">Wallet short — collect on delivery</span>
          )}
          <span className={`ad-status st-${order.status}`}>
            {STATUS_LABEL[order.status] ?? order.status}
          </span>
        </div>
      </div>

      {/* When it came in, and what it is for. Two dates on one line because
          the gap between them is the thing worth seeing at a glance — an order
          placed today for Sunday behaves nothing like one placed a week ago.
          Deliberately NOT added to the Production table: that table aggregates
          by delivery date, and several orders on one row can have been placed
          on different days, so there is no single order date to print there. */}
      <div className="ad-order-when">
        placed {dayDate(isoInZone(order.created_at, timezone))}, for{" "}
        {dayDate(order.delivery_date)}
      </div>

      <div className="ad-order-packs">{packs || "No packs"}</div>

      <div className="ad-order-line">
        <span>{customer.phone ?? "—"}</span>
        <span>
          {sample ? (
            <span className="ad-free">Free · worth {rupees(order.subtotal)}</span>
          ) : (
            <>{rupees(order.total)}<Discount order={order} /></>
          )}
        </span>
      </div>

      {/* The "Prefers Morning" badge was removed on 2026-08-16 — dead UI. The
          customer page stopped sending a preference, so it only ever appeared
          on two legacy test rows. orders.time_preference and place_order's
          p_time_preference both stay; only the badge is gone. Note that manual
          entry can still set one, and the Confirm template still echoes it. */}

      {order.address_note && (
        <div className="ad-order-find">{order.address_note}</div>
      )}

      {order.notes && <div className="ad-order-note">{order.notes}</div>}

      {/* Fixes a wrong quantity, a sale that should have been a sample, or a
          delivery date entered before this order existed to hold it — the
          three gaps that used to mean asking Claude to patch the row by
          hand. Shown whatever the status: a cancelled order can still have
          the wrong pack count on it. */}
      {onEdit && (
        <button
          type="button"
          className="ad-editlink"
          onClick={() => onEdit(order)}
        >
          Edit order
        </button>
      )}

      {error && <div className="ad-err">{error}</div>}

      {notice && (
        <div className="ad-notice" role="status">
          {notice}
        </div>
      )}

      {order.status === "cancelled" ? (
        <>
          <div className="ad-order-cancelled">Cancelled — not counted in the forecast</div>
          {/* Said from the row itself, so it is still true after a reload.
              admin_cancel_order refunds exactly this case. */}
          {refund > 0 && !notice && (
            <div className="ad-notice">Refunded {rupees(refund)} to wallet.</div>
          )}
          {refundDue && !notice && <div className="ad-notice">{refundDue}</div>}
          <div className="ad-order-actions">
            {restore.ok && confirmRestore ? (
              <div className="ad-confirm" role="alert">
                <span>{restore.warn}</span>
                <div className="ad-confirm-actions">
                  <button type="button" className="ad-step" disabled={statusBusy} onClick={restoreOrder}>
                    {statusBusy ? "Restoring…" : "Yes, restore it"}
                  </button>
                  <button type="button" className="ad-step" onClick={() => setConfirmRestore(false)}>
                    Keep it cancelled
                  </button>
                </div>
              </div>
            ) : restore.ok ? (
              <button
                type="button"
                className="ad-step"
                disabled={statusBusy}
                onClick={restore.warn ? () => setConfirmRestore(true) : restoreOrder}
              >
                {statusBusy ? "…" : "Restore to confirmed"}
              </button>
            ) : (
              restore.reason && <p className="ad-order-why">{restore.reason}</p>
            )}
          </div>
          {deletable && renderDelete()}
        </>
      ) : (
        <>
          {/* ---- axis 1: payment. Writes payment_status only. ---- */}
          <div className="ad-axis">Payment</div>
          {sample ? (
            <div className="ad-pay is-na">
              <span className="ad-pay-state">Sample — nothing to collect</span>
            </div>
          ) : walletPaid ? (
            /* Taken by the database when it was marked Delivered. Nothing to
               undo by hand: the ledger is append-only. */
            <div className="ad-pay is-paid">
              <span className="ad-pay-state">Paid from wallet</span>
            </div>
          ) : walletHeld ? (
            <div className="ad-pay is-na">
              <span className="ad-pay-state">
                Wallet · {rupees(order.total)} — taken when delivered
              </span>
            </div>
          ) : order.payment_status === "paid" ? (
            <div className="ad-pay is-paid">
              <span className="ad-pay-state">
                Paid{order.payment_method ? ` · ${METHOD_LABEL[order.payment_method] ?? order.payment_method}` : ""}
              </span>
              <button
                type="button"
                className="ad-mini"
                disabled={payBusy}
                onClick={() => setPayment("pending")}
              >
                {payBusy ? "…" : "Undo"}
              </button>
            </div>
          ) : askMethod ? (
            <div className="ad-pay is-asking" role="group" aria-label="How did they pay?">
              <span className="ad-pay-state">Paid how?</span>
              <div className="ad-pay-methods">
                {PAYMENT_METHODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className="ad-step is-primary"
                    disabled={payBusy}
                    onClick={() => setPayment("paid", m)}
                  >
                    {METHOD_LABEL[m]}
                  </button>
                ))}
                <button
                  type="button"
                  className="ad-mini"
                  disabled={payBusy}
                  onClick={() => setAskMethod(false)}
                >
                  Not now
                </button>
              </div>
            </div>
          ) : (
            <div className="ad-pay is-pending">
              <span className="ad-pay-state">
                Unpaid · {rupees(order.total)}
                {/* Counted from the delivery day, so an order for a day that
                    hasn't arrived is waiting rather than late. */}
                {waiting !== null && waiting > 0 && (
                  <span className="ad-pay-age">
                    {waiting} day{waiting === 1 ? "" : "s"}
                  </span>
                )}
                {waiting === 0 && <span className="ad-pay-age is-today">due today</span>}
                {waiting !== null && waiting < 0 && (
                  <span className="ad-pay-age is-future">not due yet</span>
                )}
              </span>
              <button
                type="button"
                className="ad-step is-primary"
                disabled={payBusy}
                onClick={() => setAskMethod(true)}
              >
                {payBusy ? "…" : "Mark paid"}
              </button>
            </div>
          )}

          {/* ---- axis 2: status. The only writer of orders.status. ---- */}
          <div className="ad-axis">Status</div>
          <div className="ad-order-steps">
            <button
              type="button"
              className="ad-step"
              disabled={!back || statusBusy}
              onClick={() => back && setStatus(back)}
            >
              ← {back ? STATUS_LABEL[back] : "Back"}
            </button>
            <button
              type="button"
              className="ad-step is-primary"
              disabled={!forward || statusBusy}
              onClick={() => forward && setStatus(forward)}
            >
              {forward ? STATUS_LABEL[forward] : "Delivered"} →
            </button>
          </div>

          {/* The bridge between the two axes, and the only place they touch:
              a status change SUGGESTS its message. Tapping it opens WhatsApp
              with the text prefilled; WhatsApp's own Send still has to be
              pressed. Nothing here sends, and dismissing changes no data. */}
          {offer && waNumber && messages[offer.key] && (
            <div className="ad-offer" role="status">
              <span>
                Now {STATUS_LABEL[offer.to] ?? offer.to}. Send the{" "}
                {messages[offer.key].label.toLowerCase()} message?
              </span>
              <div className="ad-offer-actions">
                <a
                  className="ad-wa"
                  href={link(messages[offer.key].text)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setOffer(null)}
                >
                  {messages[offer.key].label}
                </a>
                <button type="button" className="ad-mini" onClick={() => setOffer(null)}>
                  Not now
                </button>
              </div>
            </div>
          )}

          {/* ---- axis 3: messages. Writes nothing, ever. ---- */}
          {waNumber && (
            <>
              <div className="ad-axis">Message</div>
              <button
                type="button"
                className="ad-wa ad-wa-toggle"
                aria-expanded={menuOpen}
                aria-controls={`wa-${order.id}`}
                onClick={() => setMenuOpen((v) => !v)}
              >
                WhatsApp {customer.name ?? "customer"} {menuOpen ? "▴" : "▾"}
              </button>
              {menuOpen && (
                <div className="ad-wa-menu" id={`wa-${order.id}`}>
                  {MENU.map((key) => (
                    <a
                      key={key}
                      className="ad-wa-item"
                      href={link(messages[key].text)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMenuOpen(false)}
                    >
                      <strong>{messages[key].label}</strong>
                      <span>{messages[key].hint}</span>
                    </a>
                  ))}
                </div>
              )}
            </>
          )}

          {confirmCancel ? (
            <div className="ad-confirm" role="alert">
              <span>
                Cancel {order.reference}? It stays on record as cancelled and
                stops counting toward the milk and paneer.
                {cancelMoneyLine(order)
                  ? ` ${cancelMoneyLine(order)}`
                  : walletHeld
                    ? " The wallet hold is released."
                    : ""}{" "}
                You can restore it until the cutoff.
              </span>
              <div className="ad-confirm-actions">
                <button
                  type="button"
                  className="ad-step is-danger"
                  disabled={statusBusy}
                  onClick={cancelOrder}
                >
                  {statusBusy ? "Cancelling…" : "Yes, cancel it"}
                </button>
                <button
                  type="button"
                  className="ad-step"
                  onClick={() => setConfirmCancel(false)}
                >
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="ad-cancel-link"
              onClick={() => {
                setConfirmDelete(false);
                setConfirmCancel(true);
              }}
            >
              Cancel this order
            </button>
          )}
          {deletable && !confirmCancel && renderDelete()}
        </>
      )}
    </article>
  );
}

/* ================================================== edit order */

/* Closes the one gap Add-a-WhatsApp-order always had: once an order existed
   there was no way to touch it again. A miscounted pack, a sale that should
   have been a free sample, a delivery date entered before the order existed
   to hold it — all three used to mean asking Claude to patch the row by
   hand. This is the same shape as ManualEntry (type switch, pack steppers,
   DateField) but writing PATCH/DELETE/POST against an order that already
   exists rather than POSTing a new one.

   Money and payment_status follow the same rule ManualEntry uses when it
   creates a sample: order_type decides them, never the other way round. The
   one extra case here — ManualEntry never has to face it — is an order that
   was a sample and is being turned back into a sale. There is nothing to
   preserve from "not_applicable", so it becomes 'pending'; anything already
   paid or pending when only the pack count changes is left exactly as the
   Payment control on the card set it. */
function EditOrder({ order, products, sampleProduct, settings, dates, onClose, onSaved, onExpired }) {
  const startingType = order.order_type === "sample" ? "sample" : "sale";
  const [orderType, setOrderType] = useState(startingType);
  // Paid, by any method: items, total and type are locked; only the delivery
  // date can still move. See isEditLocked.
  const locked = isEditLocked(order);

  // Subscriber pricing follows the customer's saved flag here. There is no
  // tick-box in this form on purpose: re-saving an order must not silently
  // flip what a customer pays, and the flag is changed where the customer is
  // chosen (Add order), not while correcting a quantity.
  const isSubscriber = Boolean(order.customer?.is_subscriber);
  const isSampleEntry = orderType === "sample" && sampleProduct;

  const [date, setDate] = useState(order.delivery_date);

  // Seed the steppers from the order's own items, matched by product_id —
  // not by weight_grams, which two products could someday share. Anything
  // that doesn't match a current product (a discontinued pack) is dropped
  // from the stepper but not from the order until Save is pressed.
  const initialQty = useMemo(() => {
    const q = {};
    for (const item of order.items ?? []) {
      if (!item.product_id) continue;
      q[item.product_id] = (q[item.product_id] ?? 0) + Number(item.quantity ?? 0);
    }
    return q;
  }, [order.items]);
  const [qty, setQty] = useState(initialQty);

  const initialSampleQty = useMemo(() => {
    if (!sampleProduct) return 1;
    const match = (order.items ?? []).find((i) => i.product_id === sampleProduct.id);
    return match ? Number(match.quantity) || 1 : 1;
  }, [order.items, sampleProduct]);
  const [sampleQty, setSampleQty] = useState(initialSampleQty);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const lines = useMemo(() => {
    if (isSampleEntry) {
      return [
        {
          product_id: sampleProduct.id,
          quantity: sampleQty,
          unit_price: Number(sampleProduct.price),
          weight_grams: sampleProduct.weight_grams,
        },
      ];
    }
    return products
      .filter((p) => (qty[p.id] ?? 0) > 0)
      .map((p) => ({
        product_id: p.id,
        quantity: qty[p.id],
        unit_price: unitPrice(p, isSubscriber),
        weight_grams: p.weight_grams,
      }));
  }, [products, qty, isSampleEntry, sampleProduct, sampleQty, isSubscriber]);

  const subtotal = lines.reduce((sum, l) => sum + l.unit_price * l.quantity, 0);
  const deliveryCharge = isSampleEntry ? 0 : Number(settings?.delivery_charge ?? 0);
  const discount = Number(order.reward_discount ?? 0);
  const total = isSampleEntry ? 0 : Math.round((subtotal + deliveryCharge - discount) * 100) / 100;
  const invalidDiscount = discount > 0 && (isSampleEntry || subtotal < discount);

  const ready = locked
    ? Boolean(date) && date !== order.delivery_date
    : !invalidDiscount && lines.length > 0 && date && (orderType === "sale" || Boolean(sampleProduct));

  async function submit() {
    setBusy(true);
    setError(null);
    if (locked) {
      // Only the date. Nothing about money or packs is sent.
      try {
        await db(`orders?id=eq.${order.id}&payment_status=eq.paid`, {
          method: "PATCH",
          body: { delivery_date: date },
          prefer: "return=minimal",
        });
        await onSaved?.();
      } catch (e) {
        if (e instanceof SessionExpired) onExpired();
        else setError(e.message);
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      // payment_status: only touched when the type switch demands it. A
      // plain quantity fix leaves whatever the Payment control already set.
      let payment_status = order.payment_status;
      if (orderType === "sample") {
        payment_status = "not_applicable";
      } else if (order.order_type === "sample") {
        payment_status = "pending";
      }

      await db(`orders?id=eq.${order.id}`, {
        method: "PATCH",
        body: {
          delivery_date: date,
          order_type: orderType,
          subtotal,
          delivery_charge: deliveryCharge,
          total,
          payment_status,
        },
        prefer: "return=minimal",
      });

      // Items are replaced wholesale rather than diffed line by line — this
      // form never had a stable per-line identity to diff against, and at
      // Navera's order size (one or two pack sizes) there is nothing a diff
      // would save. Delete-then-insert is not atomic over PostgREST; if the
      // insert fails the order is briefly itemless, which is why the error
      // below says so explicitly rather than a generic "try again".
      await db(`order_items?order_id=eq.${order.id}`, {
        method: "DELETE",
        prefer: "return=minimal",
      });
      await db("order_items", {
        method: "POST",
        body: lines.map((l) => ({ order_id: order.id, ...l })),
        prefer: "return=minimal",
      });

      await onSaved?.();
    } catch (e) {
      if (e instanceof SessionExpired) {
        onExpired();
        return;
      }
      setError(
        `${e.message} — the order's packs may be empty until this is fixed. Reopen Edit and try again.`
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ad-modal-backdrop" onClick={onClose}>
      <section className="ad-entry" onClick={(e) => e.stopPropagation()}>
        <div className="ad-entry-head">
          <h2>Edit {order.reference}</h2>
          <button type="button" className="ad-close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        {locked && (
          <>
            <p className="ad-note ad-locked" role="note">
              {EDIT_LOCKED_MESSAGE}
            </p>
            <div className="ad-order-packs">
              {packLine(order.items ?? []) || "No packs"} · {rupees(order.total)}<Discount order={order} />
            </div>
            <p className="ad-note">You can still move it to another delivery date.</p>
          </>
        )}

        {!locked && (
          <>
        <div className="ad-typeswitch" role="group" aria-label="What is this order?">
          <button
            type="button"
            className="ad-type"
            aria-pressed={orderType === "sale"}
            onClick={() => setOrderType("sale")}
          >
            Sale
          </button>
          <button
            type="button"
            className="ad-type"
            aria-pressed={orderType === "sample"}
            disabled={!sampleProduct}
            onClick={() => setOrderType("sample")}
          >
            Sample
          </button>
        </div>

        {orderType === "sample" && !sampleProduct && (
          <div className="ad-err">
            The {SAMPLE_WEIGHT_GRAMS}g sample pack isn&apos;t in the products
            table, so this can&apos;t be saved as a sample.
          </div>
        )}

        {startingType === "sale" && orderType === "sample" && (
          <p className="ad-note">
            This will stop collecting {rupees(order.total)} on delivery and
            mark it not applicable — nothing is owed on a sample.
          </p>
        )}
        {startingType === "sample" && orderType === "sale" && (
          <p className="ad-note">
            This turns it back into a real sale. Payment will show as unpaid
            until you mark it paid on the card.
          </p>
        )}

        <div className="ad-sub">{isSampleEntry ? "Sample packs" : "Packs"}</div>

        {isSubscriber && !isSampleEntry && (
          <p className="ad-note" style={{ marginTop: 0, marginBottom: 10 }}>
            This customer is a subscriber, so packs are priced at the
            subscriber price.
          </p>
        )}

        {isSampleEntry ? (
          <div className="qty">
            <span className="lbl">
              {sampleProduct.weight_grams}g · free
              <span className="sub">worth {rupees(Number(sampleProduct.price) * sampleQty)}</span>
            </span>
            <div className="ctrls">
              <button
                type="button"
                aria-label={`One less ${sampleProduct.weight_grams}g sample`}
                onClick={() => setSampleQty((n) => Math.max(1, n - 1))}
              >
                −
              </button>
              <span className="n">{sampleQty}</span>
              <button
                type="button"
                aria-label={`One more ${sampleProduct.weight_grams}g sample`}
                onClick={() => setSampleQty((n) => Math.min(50, n + 1))}
              >
                +
              </button>
            </div>
          </div>
        ) : (
          products.map((p) => (
            <div className="qty" key={p.id}>
              <span className="lbl">
                <PackLabel p={p} isSubscriber={isSubscriber} />
              </span>
              <div className="ctrls">
                <button
                  type="button"
                  aria-label={`One less ${p.weight_grams}g pack`}
                  onClick={() =>
                    setQty((q) => ({ ...q, [p.id]: Math.max(0, (q[p.id] ?? 0) - 1) }))
                  }
                >
                  −
                </button>
                <span className="n">{qty[p.id] ?? 0}</span>
                <button
                  type="button"
                  aria-label={`One more ${p.weight_grams}g pack`}
                  onClick={() =>
                    setQty((q) => ({ ...q, [p.id]: Math.min(50, (q[p.id] ?? 0) + 1) }))
                  }
                >
                  +
                </button>
              </div>
            </div>
          ))
        )}

          </>
        )}

        <DateField dates={dates} value={date} onChange={setDate} />

        {!locked && (
          <div className={`ad-entry-total${isSampleEntry ? " is-sample" : ""}`}>
            <span>{isSampleEntry ? "Sample — nothing to collect" : "To collect on delivery"}</span>
            {invalidDiscount ? <span role="alert">Keep a sale of at least {rupees(discount)} to cover the referral discount.</span> :
              <strong>{rupees(total)}<Discount order={order} /></strong>}
          </div>
        )}

        {error && <div className="ad-err">{error}</div>}

        <button className="cta" disabled={!ready || busy} onClick={submit}>
          {busy ? "Saving…" : locked ? "Move to this date" : "Save changes"}
        </button>
      </section>
    </div>
  );
}
