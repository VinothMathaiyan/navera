// What the Deliver tab shows when a customer asks for the scanner.
//
// QR_IMAGE is Navera's own PhonePe merchant QR (payee "NAVERA"), shown exactly
// as PhonePe issued it. It is a merchant code, so the screen does not try to
// rebuild it with the amount filled in — editing a merchant QR can break it.
// The customer types the amount shown above the code.
//
// UPI_ID: PLACEHOLDER. The founder will supply it (2026-12-12). While it is an
// empty string nothing is shown; once filled in, it appears under the QR for
// anyone who would rather type it than scan.
export const QR_IMAGE = "/upi-qr.jpg";
export const UPI_ID = "";
export const PAYEE_NAME = "NAVERA";
