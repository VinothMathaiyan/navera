// Cancel / restore / delete / wallet rules. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import * as r from "../app/admin/order-rules.js";

const eq = (name, actual, expected) => test(name, () => assert.deepEqual(actual, expected));
const st={cutoff_time:"18:00:00"};
eq("before cutoff", r.isPastCutoff("2026-12-13",st,{date:"2026-12-12",time:"17:59"}), false);
eq("at cutoff", r.isPastCutoff("2026-12-13",st,{date:"2026-12-12",time:"18:00"}), true);
eq("days before", r.isPastCutoff("2026-12-13",st,{date:"2026-12-10",time:"23:00"}), false);
eq("delivery day", r.isPastCutoff("2026-12-13",st,{date:"2026-12-13",time:"01:00"}), true);
eq("month edge", r.isPastCutoff("2027-01-01",st,{date:"2026-12-31",time:"18:30"}), true);
eq("tz", r.nowInZone("Asia/Kolkata", new Date("2026-12-11T13:00:00Z")), {date:"2026-12-11",time:"18:30"});
const w={payment_choice:"wallet",payment_status:"pending",wallet_short:false,status:"confirmed",total:"170"};
eq("held", r.isWalletHeld(w), true);
eq("held not short", r.isWalletShort(w), false);
eq("delivered failed debit = short", r.isWalletShort({...w,status:"delivered"}), true);
eq("delivered not held", r.isWalletHeld({...w,status:"delivered"}), false);
eq("flag short", r.isWalletShort({...w,payment_choice:"cod",wallet_short:true}), true);
eq("cancelled not short", r.isWalletShort({...w,wallet_short:true,status:"cancelled"}), false);
eq("wallet paid", r.isWalletPaid({payment_status:"paid",payment_method:"wallet"}), true);
/* Refunds on cancel (2026-12-22): wallet-paid back to the wallet; UPI or cash refunded by hand */
const paid = (m, total = "410") => ({payment_status:"paid",payment_method:m,total});
eq("refund wallet", r.refundOnCancel(paid("wallet")), 410);
eq("no wallet refund upi", r.refundOnCancel(paid("upi")), 0);
eq("no wallet refund cash", r.refundOnCancel(paid("cash")), 0);
eq("no refund pending", r.refundOnCancel(w), 0);
eq("refund due upi", r.refundDueOnCancel(paid("upi")), 410);
eq("refund due cash", r.refundDueOnCancel(paid("cash")), 410);
eq("no refund due wallet", r.refundDueOnCancel(paid("wallet")), 0);
eq("no refund due unpaid", r.refundDueOnCancel(w), 0);
eq("no refund due when nothing was paid", r.refundDueOnCancel(paid("upi", 0)), 0);
eq("confirm wallet", r.cancelMoneyLine(paid("wallet","165")), "₹165 paid from the wallet goes back to their wallet.");
eq("confirm upi", r.cancelMoneyLine(paid("upi","165")), "₹165 was paid by UPI. It does not go to the wallet: you refund it by hand.");
eq("confirm cash", r.cancelMoneyLine(paid("cash","165")), "₹165 was paid by cash. It does not go to the wallet: you refund it by hand.");
eq("confirm unpaid", r.cancelMoneyLine(w), "");
eq("after cancel wallet", r.cancelledMessage({refunded_to_wallet:165,refund_due:0}, paid("wallet","165")), "Refunded ₹165 to wallet.");
eq("after cancel upi", r.cancelledMessage({refunded_to_wallet:0,refund_due:165}, paid("upi","165")), "Cancelled. ₹165 was paid by UPI. Please refund it by hand.");
eq("after cancel cash", r.cancelledMessage({refunded_to_wallet:0,refund_due:165}, paid("cash","165")), "Cancelled. ₹165 was paid by cash. Please refund it by hand.");
eq("after cancel held", r.cancelledMessage({refunded_to_wallet:0,refund_due:0}, w, true), "Cancelled. Wallet hold released.");
eq("after cancel unpaid", r.cancelledMessage({refunded_to_wallet:0,refund_due:0}, w), "Cancelled.");
eq("cancelled upi note", r.refundDueNote({...paid("upi","165"),status:"cancelled"}), "₹165 was paid. Refund by hand if you haven't yet.");
eq("cancelled wallet no note", r.refundDueNote({...paid("wallet","165"),status:"cancelled"}), "");
eq("live upi no note", r.refundDueNote({...paid("upi","165"),status:"confirmed"}), "");
eq("can delete unpaid cod order", r.canDelete({...w,payment_choice:"cod"}), true);
eq("cannot delete a wallet-choice order", r.canDelete(w), false);
eq("cannot delete a wallet-short order", r.canDelete({...w,payment_choice:"cod",wallet_short:true}), false);
eq("can delete an unpaid sample", r.canDelete({payment_status:"not_applicable"}), true);
eq("cannot delete paid", r.canDelete({payment_status:"paid"}), false);
const now={date:"2026-12-11",time:"19:00"};
eq("restore ok", r.restoreCheck({...w,status:"cancelled",delivery_date:"2026-12-13"},st,now).ok, true);
eq("restore past cutoff", r.restoreCheck({...w,status:"cancelled",delivery_date:"2026-12-12"},st,now).ok, false);
eq("restore wallet-refunded", r.restoreCheck({status:"cancelled",payment_status:"paid",payment_method:"wallet",total:5,delivery_date:"2026-12-20"},st,now).ok, false);
eq("restore upi-paid needs the warning", r.restoreCheck({status:"cancelled",payment_status:"paid",payment_method:"upi",total:165,delivery_date:"2026-12-20"},st,now),
  {ok:true,reason:null,warn:"₹165 was paid by UPI. It may already have been refunded by hand. Restore anyway?"});
eq("restore unpaid no warning", r.restoreCheck({...w,status:"cancelled",delivery_date:"2026-12-13"},st,now).warn, null);
eq("restore live order", r.restoreCheck(w,st,now).ok, false);
eq("restoreWrite covered", r.restoreWrite(w, 170), {status:"confirmed"});
eq("restoreWrite short", r.restoreWrite(w, 169.5), {status:"confirmed",payment_choice:"cod",wallet_short:true});
eq("restoreWrite cod", r.restoreWrite({...w,payment_choice:"cod"}, 0), {status:"confirmed"});


/* WhatsApp payment sentence (2026-12-11) */
const rs = (n) => "₹" + Number(n);
eq("msg wallet paid", r.paymentSentence({payment_status:"paid",payment_method:"wallet",total:165}, rs), "Paid from your Navera wallet.");
eq("msg wallet held", r.paymentSentence({payment_choice:"wallet",payment_status:"pending",wallet_short:false,status:"confirmed",total:165}, rs), "Paid from your Navera wallet.");
eq("msg wallet short", r.paymentSentence({payment_choice:"wallet",payment_status:"pending",wallet_short:true,status:"confirmed",total:165}, rs), "₹165 to pay on delivery.");
eq("msg weekly short cod", r.paymentSentence({payment_choice:"cod",payment_status:"pending",wallet_short:true,status:"confirmed",total:165}, rs), "₹165 to pay on delivery.");
eq("msg upi paid", r.paymentSentence({payment_choice:"upi",payment_status:"paid",payment_method:"upi",total:165}, rs), "Already paid.");
eq("msg cod", r.paymentSentence({payment_choice:"cod",payment_status:"pending",total:410}, rs), "₹410 to pay on delivery.");
eq("msg whatsapp order", r.paymentSentence({payment_status:"pending",total:170}, rs), "₹170 to pay on delivery.");

/* Edit lock (2026-12-11) */
eq("edit locked when paid cash", r.isEditLocked({payment_status:"paid",payment_method:"cash"}), true);
eq("edit locked when paid wallet", r.isEditLocked({payment_status:"paid",payment_method:"wallet"}), true);
eq("edit open when pending", r.isEditLocked({payment_status:"pending"}), false);
eq("edit open for sample", r.isEditLocked({payment_status:"not_applicable"}), false);
