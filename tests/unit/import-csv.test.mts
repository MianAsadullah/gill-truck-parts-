/**
 * CSV import. The failure modes that matter: a quoted comma splitting a
 * description in two, a re-uploaded file creating duplicates, and a bad row
 * quietly "fixed" into the wrong data.
 */
import {
  parseCsv, toRecords, parseAmount, parseBool, validateParts, validateCompanies, issuesToCsv, CsvError,
} from "../../src/lib/import-csv";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const throws = (fn: () => unknown, label: string) => {
  try { fn(); fail++; console.log("FAIL " + label + " (did not throw)"); } catch (e) { if (e instanceof CsvError) pass++; else { fail++; console.log("FAIL " + label + " wrong error"); } }
};

/* parser */
eq(parseCsv("a,b\n1,2"), [["a", "b"], ["1", "2"]], "plain LF");
eq(parseCsv("a,b\r\n1,2\r\n"), [["a", "b"], ["1", "2"]], "CRLF and trailing newline");
eq(parseCsv('a,b\n"x, y",2'), [["a", "b"], ["x, y", "2"]], "quoted comma stays in one field");
eq(parseCsv('a\n"say ""hi"""'), [["a"], ['say "hi"']], "doubled quotes");
eq(parseCsv('a,b\n"line1\nline2",2'), [["a", "b"], ["line1\nline2", "2"]], "newline inside quotes");
eq(parseCsv("﻿a,b\n1,2")[0], ["a", "b"], "BOM stripped");
eq(parseCsv("a,b\n\n\n1,2\n,\n"), [["a", "b"], ["1", "2"]], "blank and comma-only lines dropped");
eq(parseCsv("a,b\n1,"), [["a", "b"], ["1", ""]], "trailing empty field kept");
throws(() => parseCsv('a\n"unterminated'), "unterminated quote is an error, not silent truncation");
throws(() => toRecords([]), "empty file");

/* header normalisation and row numbers */
{
  const { headers, records } = toRecords(parseCsv("SKU, Standard Price ,Bin_Location\nA1,5,B2"));
  eq(headers, ["sku", "standardprice", "binlocation"], "headers normalised");
  eq(records[0], { row: 2, values: { sku: "A1", standardprice: "5", binlocation: "B2" } }, "row numbers match the spreadsheet");
}

/* amounts and booleans */
eq(parseAmount("$1,234.50"), 1234.5, "currency formatting");
eq(parseAmount("(12.00)"), -12, "accounting negative");
eq(parseAmount("-3"), -3, "minus sign");
eq(parseAmount(""), null, "blank is null");
eq(parseAmount("12abc"), null, "garbage is null, not 12");
eq(parseAmount("1.2.3"), null, "two decimals is null");
eq(parseBool("Yes", false), true, "yes");
eq(parseBool("", true), true, "blank takes the default");
eq(parseBool("maybe", true), null, "unrecognised is null");

const none = { skus: new Set<string>(), barcodes: new Set<string>() };
const parts = (csv: string, existing = none) => {
  const { headers, records } = toRecords(parseCsv(csv));
  return validateParts(headers, records, existing);
};

/* parts */
{
  const r = parts("sku,description,standard price\nF-1,Filter,12.50\nF-2,\"Hose, 2in\",$8");
  eq(r.errors, [], "clean file has no errors");
  eq(r.valid.length, 2, "two valid rows");
  eq(r.valid[1].data.description, "Hose, 2in", "comma in description survives");
  eq(r.valid[0].data.minimumPrice, 12.5, "blank minimum defaults to the standard price");
  eq(r.valid[0].data.unitOfMeasure, "EA", "unit defaults to EA");
  eq(r.valid[0].data.isTaxable, true, "taxable defaults to yes");
}
eq(parts("sku,description\nA,B").fatal, "Missing required column(s): standardprice.", "missing required column is fatal");
{
  const r = parts("sku,description,standardprice\n,x,5\nA,,5\nB,y,abc\nC,z,-1");
  eq(r.errors.map((e) => e.row + ":" + e.field), ["2:sku", "3:description", "4:standardPrice", "5:standardPrice"], "each bad row reported with its row number");
  eq(r.valid.length, 0, "no bad row slips through");
}
{
  const r = parts("sku,description,standardprice,minimumprice\nA,x,10,12");
  eq(r.errors[0]?.field, "minimumPrice", "minimum above standard is an error");
}
{
  const r = parts("sku,description,standardprice\nA1,x,1\na1,y,2", { skus: new Set(["OLD"]), barcodes: new Set() });
  eq(r.valid.length, 1, "in-file duplicate SKU (any case) keeps the first");
  eq(r.duplicates[0].message, "a1 repeats row 2 of this file.", "duplicate points at the first occurrence");
}
{
  const r = parts("sku,description,standardprice\nold,x,1", { skus: new Set(["OLD"]), barcodes: new Set() });
  eq(r.duplicates.length, 1, "SKU already in database is skipped, case-insensitively");
  eq(r.valid.length, 0, "and not imported");
}
{
  const r = parts("sku,description,standardprice,barcode\nA,x,1,111\nB,y,1,111\nC,z,1,222", { skus: new Set(), barcodes: new Set(["222"]) });
  eq(r.errors.map((e) => e.row), [3, 4], "duplicate barcode in file and in database are both errors");
  eq(r.valid.map((v) => v.row), [2], "only the clean row remains");
}
{
  const r = parts("sku,description,standardprice,taxable\nA,x,1,maybe");
  eq(r.errors[0]?.field, "taxable", "unrecognised taxable value is an error");
}

/* customers / vendors */
const companies = (csv: string, existing: string[], kind: "customer" | "vendor" = "customer") => {
  const { headers, records } = toRecords(parseCsv(csv));
  return validateCompanies(headers, records, new Set(existing), kind);
};
{
  const r = companies("Company Name,Email,Credit Limit,Tax Exempt\nAcme Haulage,a@acme.com,\"5,000\",yes\nBad Co,not-an-email,0,no", []);
  eq(r.valid.length, 1, "valid customer imported");
  eq(r.valid[0].data.creditLimit, 5000, "credit limit parsed");
  eq(r.valid[0].data.taxExempt, true, "tax exempt parsed");
  eq(r.errors[0], { row: 3, field: "email", message: "Email address is not valid." }, "bad email reported");
}
{
  const r = companies("companyname\nAcme\nacme\nBeta", ["BETA"]);
  eq(r.valid.map((v) => v.data.companyName), ["Acme"], "case-insensitive duplicates in file and database skipped");
  eq(r.duplicates.length, 2, "both duplicates reported");
}
{
  const r = companies("companyname,creditlimit,taxexempt\nVendorCo,999,maybe", [], "vendor");
  eq(r.errors.length, 0, "vendor ignores customer-only columns");
  eq(r.valid[0].data.creditLimit, 0, "vendor credit limit stays zero");
}
eq(companies("name\nx", []).fatal, "Missing required column(s): companyname.", "company name column required");

/* error log */
eq(
  issuesToCsv([{ row: 3, field: "sku", message: 'Bad, "quoted" value' }]),
  'row,field,problem\r\n3,sku,"Bad, ""quoted"" value"\r\n',
  "error log is valid CSV even when the message needs quoting",
);

console.log(`import-csv: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
