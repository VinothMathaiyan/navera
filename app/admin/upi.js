// What the Deliver tab shows when a customer asks for the scanner.
//
// QR_IMAGE is Navera's own PhonePe merchant QR (payee "NAVERA"), replaced
// 2026-12-12 with the one the founder confirmed as correct, shown exactly as
// PhonePe issued it (cropped to the code; payload checked identical). It is a merchant code, so the screen does not try to
// rebuild it with the amount filled in — editing a merchant QR can break it.
// The customer types the amount shown above the code.
//
// UPI_ID and PAY_PHONE: supplied by the founder 2026-12-12, shown under the QR
// and in the pay-later reminder for anyone who would rather type than scan.
// The QR's own ID is the same PhonePe handle (6385911104-oc5b) on a different
// bank suffix (@axl); PhonePe routes @ybl/@ibl/@axl to the same account.
// Set either to "" to hide it.
export const QR_IMAGE = "/upi-qr.jpg";
export const UPI_ID = "6385911104-oc5b@ybl";
export const PAYEE_NAME = "NAVERA";
export const PAY_PHONE = "63859 11104";

// The text the admin Scan button shares (2026-12-17). Built from the values
// above so there is one source; a blank one is simply left out.
export function payShareText(upi = UPI_ID, phone = PAY_PHONE, payee = PAYEE_NAME) {
  return [
    `Pay ${payee} by UPI.`,
    upi ? `UPI ID: ${upi}.` : "",
    phone ? `Or pay to ${phone}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}
