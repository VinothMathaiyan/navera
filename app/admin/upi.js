// What the Deliver tab shows when a customer asks for the scanner.
//
// QR_IMAGE is Navera's own PhonePe merchant QR (payee "NAVERA"), shown exactly
// as PhonePe issued it. It is a merchant code, so the screen does not try to
// rebuild it with the amount filled in — editing a merchant QR can break it.
// The customer types the amount shown above the code.
//
// UPI_ID: supplied by the founder 2026-12-12. Shown under the QR for anyone
// who would rather type it than scan. Note it is a personal PhonePe ID (@ybl);
// the QR above is the merchant code (@ibl). Set to "" to hide it.
export const QR_IMAGE = "/upi-qr.jpg";
export const UPI_ID = "6385911104-oc5b@ybl";
export const PAYEE_NAME = "NAVERA";
