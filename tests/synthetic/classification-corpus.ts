/**
 * A labelled corpus for the built-in classifier (PRD §6.2 "Test against a
 * representative corpus and report coverage, precision, accuracy, unresolved
 * share"). SYNTHETIC: descriptions are written in the style UK and Ghanaian
 * banks print them, with invented store numbers, references and people
 * ("SYNTHETIC …", 9999 card digits). No real statement text.
 *
 * Each case says what a careful owner would choose (`truth`), or null when the
 * description alone can't tell (a person's name, a transfer service). The
 * classifier is allowed to say "needs a purpose"; it is never allowed to apply
 * a wrong category automatically.
 *
 * TRAINING is what the dictionary was written against. HELD_OUT was written
 * afterwards as variants (other spellings, store numbers, prefixes, other
 * banks' layouts) and was not used to tune the dictionary. Both were written
 * by the same author, so HELD_OUT is a check on overfitting to exact
 * strings, not an independent sample of real statements.
 */
import type { AccountFamily } from "../../src/lib/reconcile/evidence";

export interface CorpusCase {
  readonly description: string;
  readonly typeCode: string | null;
  /** Minor units; negative = money out. */
  readonly amount: number;
  readonly family: AccountFamily;
  /** The built-in key a careful owner would choose, or null when the text can't tell. */
  readonly truth: string | null;
}

type Row = [description: string, typeCode: string | null, amount: number, family: AccountFamily, truth: string | null];
const rows = (list: Row[]): CorpusCase[] => list.map(([description, typeCode, amount, family, truth]) => ({ description, typeCode, amount, family, truth }));

export const TRAINING: readonly CorpusCase[] = rows([
  // Bills by direct debit
  ["SOUTH EAST WATER", "DD", -3210, "everyday", "water"],
  ["THAMES WATER UTILITIES", "DD", -4120, "everyday", "water"],
  ["BRITISH GAS SYNTHETIC REF 9999", "DD", -8800, "everyday", "energy"],
  ["OCTOPUS ENERGY", "DD", -12000, "everyday", "energy"],
  ["EDF ENERGY CUSTOMERS", "DD", -9500, "everyday", "energy"],
  ["EE LIMITED", "DD", -3500, "everyday", "telecoms"],
  ["VIRGIN MEDIA PYMTS", "DD", -6200, "everyday", "telecoms"],
  ["VODAFONE LTD", "DD", -2200, "everyday", "telecoms"],
  ["GIFFGAFF", "DD", -1000, "everyday", "telecoms"],
  ["TV LICENCE MBP", "DD", -1325, "everyday", "tv-licence"],
  ["NETFLIX.COM", "DEB", -1099, "everyday", "tv-streaming"],
  ["SKY DIGITAL", "DD", -4500, "everyday", "tv-streaming"],
  ["LB SYNTHETIC COUNCIL TAX", "DD", -16500, "everyday", "council-tax"],
  ["SYNTHETIC BOROUGH COUNCIL", "DD", -15200, "everyday", "council-tax"],
  // Groceries by card
  ["TESCO STORES 9999", "DEB", -6450, "everyday", "groceries"],
  ["SAINSBURYS S/MKTS", "DEB", -3820, "everyday", "groceries"],
  ["ASDA STORES 4412", "DEB", -5210, "everyday", "groceries"],
  ["LIDL GB SYNTHETIC TOWN", "DEB", -2240, "everyday", "groceries"],
  ["ALDI 77 SYNTHETIC", "DEB", -3110, "everyday", "groceries"],
  ["WM MORRISONS STORE", "DEB", -4400, "everyday", "groceries"],
  ["WAITROSE 123", "DEB", -2890, "everyday", "groceries"],
  ["OCADO RETAIL LTD", "DEB", -9120, "everyday", "groceries"],
  ["ICELAND FOODS 9999", "DEB", -1780, "everyday", "groceries"],
  ["SYNTHETIC AFRICAN FOODS LTD", "DEB", -2350, "everyday", "groceries"],
  ["TESCO EXPRESS )))", "))))", -420, "everyday", "groceries"],
  // Eating out
  ["MCDONALDS 1234", "DEB", -899, "everyday", "eating-out"],
  ["GREGGS PLC", "DEB", -345, "everyday", "eating-out"],
  ["COSTA COFFEE 43021", "DEB", -390, "everyday", "eating-out"],
  ["DELIVEROO.CO.UK", "DEB", -2450, "card", "eating-out"],
  ["JUST EAT.CO.UK LTD", "DEB", -1999, "card", "eating-out"],
  ["NANDOS SYNTHETIC", "DEB", -3420, "card", "eating-out"],
  ["UBER EATS", "DEB", -2100, "card", "eating-out"],
  // Transport
  ["TFL TRAVEL CH", "DEB", -680, "everyday", "public-transport"],
  ["TRAINLINE", "DEB", -4510, "card", "public-transport"],
  ["UBER *TRIP", "DEB", -1240, "card", "taxis"],
  ["SHELL SYNTHETIC SERVICE STN", "DEB", -6000, "everyday", "fuel"],
  ["ESSO SYNTHETIC", "DEB", -5500, "everyday", "fuel"],
  ["DVLA VEHICLE TAX", "DD", -1625, "everyday", "car-costs"],
  ["RINGGO", "DEB", -340, "everyday", "car-costs"],
  // Shopping and leisure
  ["AMAZON.CO.UK*SYNTH123", "DEB", -2599, "card", "shopping"],
  ["ARGOS LTD", "DEB", -3999, "card", "shopping"],
  ["PRIMARK SYNTHETIC", "DEB", -2400, "everyday", "clothing"],
  ["IKEA LTD", "DEB", -11900, "card", "home-goods"],
  ["B&Q 1234", "DEB", -3300, "everyday", "home-goods"],
  ["CURRYS PC WORLD", "DEB", -49900, "card", "electronics"],
  ["SPOTIFY", "DEB", -1199, "card", "subscriptions"],
  ["APPLE.COM/BILL", "DEB", -299, "card", "subscriptions"],
  ["PUREGYM LTD", "DD", -2499, "everyday", "subscriptions"],
  ["ODEON CINEMAS", "DEB", -1800, "card", "leisure"],
  ["BOOTS 1234", "DEB", -1265, "everyday", "health"],
  ["SPECSAVERS OPTICIANS", "DEB", -8900, "everyday", "health"],
  ["SYNTHETIC DENTAL PRACTICE", "DEB", -2390, "everyday", "health"],
  ["SYNTHETIC BARBERS", "DEB", -1500, "everyday", "personal-care"],
  // Insurance, childcare, education
  ["DIRECT LINE INSURANCE", "DD", -4200, "everyday", "insurance"],
  ["ADMIRAL INSURANCE", "DD", -5100, "everyday", "insurance"],
  ["VITALITY HEALTH", "DD", -3800, "everyday", "insurance"],
  ["SYNTHETIC LITTLE STARS NURSERY", "SO", -95000, "everyday", "childcare"],
  ["PARENTPAY", "DEB", -2200, "everyday", "education"],
  ["SYNTHETIC UNIVERSITY TUITION FEES", "FPO", -92500, "everyday", "education"],
  // Travel
  ["BRITISH AIRWAYS", "DEB", -65000, "card", "travel"],
  ["EASYJET SYNTHETIC", "DEB", -12000, "card", "travel"],
  ["PREMIER INN 9999", "DEB", -8900, "card", "travel"],
  ["AIRBNB * SYNTH", "DEB", -32000, "card", "travel"],
  // Giving
  ["SYNTHETIC CHURCH TITHE", "SO", -5000, "everyday", "giving-church"],
  ["SYNTHETIC METHODIST CHURCH OFFERING", "FPO", -2000, "everyday", "giving-church"],
  ["OXFAM GB", "DD", -1000, "everyday", "giving-charity"],
  ["BRITISH RED CROSS", "DD", -500, "everyday", "giving-charity"],
  ["CANCER RESEARCH UK", "DD", -800, "everyday", "giving-charity"],
  ["JUSTGIVING SYNTHETIC APPEAL", "DEB", -2500, "card", "giving-charity"],
  ["SYNTHETIC MOSQUE ZAKAT", "FPO", -15000, "everyday", "giving-church"],
  // Tax
  ["HMRC SELF ASSESSMENT", "BP", -120000, "everyday", "income-tax"],
  ["HMRC NDDS", "DD", -45000, "everyday", "income-tax"],
  // Interest and fees, the bank's own lines
  ["INTEREST CHARGED", null, -1245, "card", "interest-charges"],
  ["OVERDRAFT INTEREST", null, -380, "everyday", "interest-charges"],
  ["MONTHLY ACCOUNT FEE", null, -300, "everyday", "interest-charges"],
  ["NON-STERLING TRANSACTION FEE", null, -75, "everyday", "interest-charges"],
  ["LATE PAYMENT FEE", null, -1200, "card", "interest-charges"],
  // Cash
  ["CASH WITHDRAWAL SYNTHETIC BANK 12MAR", "CPT", -10000, "everyday", "cash-withdrawal"],
  ["LINK ATM SYNTHETIC ST", "CPT", -2000, "everyday", "cash-withdrawal"],
  ["CASH SYNTHETIC HIGH ST", "ATM", -5000, "everyday", "cash-withdrawal"],
  // Investments and debt
  ["VANGUARD ASSET SYNTH ISA", "DD", -50000, "everyday", "investment-contribution"],
  ["HARGREAVES LANSDOWN", "DD", -25000, "everyday", "investment-contribution"],
  ["SYNTHETIC BUILDING SOC MORTGAGE", "DD", -110000, "everyday", "mortgage-payment"],
  ["KLARNA SYNTHETIC", "DD", -3333, "everyday", "bnpl"],
  // Money in
  ["CHILD BENEFIT", "BGC", 10230, "everyday", "benefits"],
  ["HMRC CHB SYNTHETIC", "BGC", 10230, "everyday", "benefits"],
  ["DWP UC SYNTHETIC", "BGC", 45000, "everyday", "benefits"],
  ["GROSS INTEREST", null, 125, "saving", "interest-dividends"],
  ["INTEREST PAID", null, 210, "everyday", "interest-dividends"],
  ["SYNTHETIC EMPLOYER LTD SALARY", "BGC", 250000, "everyday", "salary"],
  ["SYNTHETIC CO PAYROLL", "BGC", 230000, "everyday", "salary"],
  ["TESCO STORES 9999 REFUND", "DEB", 1200, "card", "groceries"],
  ["AMAZON.CO.UK REFUND", "DEB", 2599, "card", "shopping"],
  // Remittance and mobile money: never a purpose from the service name
  ["WORLDREMIT SYNTHETIC", "DEB", -8000, "everyday", "family-support-ghana"],
  ["REMITLY* SYNTHETIC", "DEB", -10000, "everyday", "family-support-ghana"],
  ["WISE PAYMENTS LTD", "FPO", -20000, "everyday", null],
  ["LEMFI SYNTHETIC", "FPO", -15000, "everyday", null],
  ["MTN MOMO SYNTHETIC", "FPO", -5000, "everyday", null],
  ["TAPTAP SEND", "DEB", -6000, "everyday", "family-support-ghana"],
  // People and unclear payees: the text can't tell
  ["SYNTHETIC J SMITH", "FPO", -5000, "everyday", null],
  ["SYNTHETIC K MENSAH RENT", "SO", -85000, "everyday", "rent"],
  ["SYNTHETIC A OWUSU", "FPI", 20000, "everyday", null],
  ["SYNTHETIC LTD", "DEB", -4500, "everyday", null],
  ["PAYPAL *SYNTHETIC", "DEB", -1500, "card", null],
  ["TESCO BANK SYNTHETIC", "DD", -25000, "everyday", null],
  ["BARCLAYCARD", "DD", -30000, "everyday", null],
  // Ghana
  ["SHOPRITE ACCRA MALL", "POS", -45000, "everyday", "groceries"],
  ["ECG PREPAID SYNTHETIC", "POS", -20000, "everyday", "energy"],
  ["GHANA WATER COMPANY", "POS", -8000, "everyday", "water"],
  ["MTN AIRTIME SYNTHETIC", "POS", -2000, "everyday", "telecoms"],
  ["DSTV SYNTHETIC", "POS", -15000, "everyday", "tv-streaming"],
  ["GOIL SYNTHETIC STATION", "POS", -30000, "everyday", "fuel"],
]);

export const HELD_OUT: readonly CorpusCase[] = rows([
  ["DD SOUTH EAST WATER REF SYN9999", null, -3310, "everyday", "water"],
  ["DIRECT DEBIT PAYMENT TO AFFINITY WATER REF SYN", null, -2900, "everyday", "water"],
  ["E.ON NEXT SYNTHETIC", "DD", -9900, "everyday", "energy"],
  ["OVO ENERGY SYNTH", "DD", -7700, "everyday", "energy"],
  ["BT GROUP PLC", "DD", -5400, "everyday", "telecoms"],
  ["THREE MOBILE SYNTH", "DD", -1600, "everyday", "telecoms"],
  ["TESCO MOBILE", "DD", -1500, "everyday", "telecoms"],
  ["TV LICENSING", "DD", -1325, "everyday", "tv-licence"],
  ["DISNEY PLUS", "DEB", -799, "card", "tv-streaming"],
  ["CARD PAYMENT TO TESCO STORES 4321 ON 12 MAR", null, -2300, "everyday", "groceries"],
  ["SAINSBURY'S S/MKT 0123", "DEB", -1890, "everyday", "groceries"],
  ["Lidl GB Synthetic", "DEB", -1450, "everyday", "groceries"],
  ["CO-OP GROUP FOOD 9999", "DEB", -820, "everyday", "groceries"],
  ["M&S SIMPLY FOOD", "DEB", -1250, "everyday", "groceries"],
  ["PRET A MANGER 999", "DEB", -640, "card", "eating-out"],
  ["STARBUCKS SYNTH", "DEB", -450, "card", "eating-out"],
  ["DOMINOS PIZZA SYN", "DEB", -2200, "card", "eating-out"],
  ["SYNTHETIC TAKEAWAY", "DEB", -1600, "card", "eating-out"],
  ["TFL TRAVEL CHARGE TFL.GOV.UK/CP", "DEB", -770, "everyday", "public-transport"],
  ["BOLT.EU/O/SYNTH", "DEB", -980, "card", "taxis"],
  ["BP CONNECT SYNTHETIC", "DEB", -5200, "everyday", "fuel"],
  ["PAYBYPHONE SYNTHETIC", "DEB", -260, "everyday", "car-costs"],
  ["AMZN MKTP UK*SYN999", "DEB", -1499, "card", "shopping"],
  ["NEXT RETAIL LTD", "DEB", -4500, "card", "clothing"],
  ["SCREWFIX DIRECT", "DEB", -2800, "everyday", "home-goods"],
  ["DUNELM SYNTHETIC", "DEB", -3500, "card", "home-goods"],
  ["MICROSOFT*365", "DEB", -799, "card", "subscriptions"],
  ["THE GYM GROUP", "DD", -2299, "everyday", "subscriptions"],
  ["LLOYDS PHARMACY 99", "DEB", -900, "everyday", "health"],
  ["AVIVA INSURANCE LTD", "DD", -3100, "everyday", "insurance"],
  ["RYANAIR SYNTH", "DEB", -8900, "card", "travel"],
  ["BOOKING.COM SYNTH", "DEB", -21000, "card", "travel"],
  ["SO SYNTHETIC PENTECOST CHURCH", null, -3000, "everyday", "giving-church"],
  ["SAVE THE CHILDREN", "DD", -1000, "everyday", "giving-charity"],
  ["UNICEF UK", "DD", -1500, "everyday", "giving-charity"],
  ["HMRC SA SYNTHETIC", "BP", -50000, "everyday", "income-tax"],
  ["ARRANGED OVERDRAFT FEE", null, -500, "everyday", "interest-charges"],
  ["CASH ADVANCE FEE", null, -300, "card", "interest-charges"],
  ["ATM SYNTHETIC ROAD 14MAR", "CPT", -4000, "everyday", "cash-withdrawal"],
  ["TRADING 212 SYNTH", "FPO", -20000, "everyday", "investment-contribution"],
  ["DWP CARERS ALLOWANCE", "BGC", 32000, "everyday", "benefits"],
  ["CREDIT INTEREST", null, 95, "saving", "interest-dividends"],
  ["SYNTHETIC EMPLOYER SALARY MAR", "BGC", 240000, "everyday", "salary"],
  ["WESTERN UNION SYNTH", "DEB", -7000, "everyday", "family-support-ghana"],
  ["SENDWAVE SYNTH", "DEB", -9000, "everyday", "family-support-ghana"],
  ["VODAFONE CASH SYNTH", "FPO", -3000, "everyday", null],
  ["SYNTHETIC B ASANTE", "FPO", -2500, "everyday", null],
  ["SYNTHETIC ST MARYS CATHOLIC SCHOOL", "FPO", -3000, "everyday", "education"],
  ["MAX MART SYNTHETIC", "POS", -35000, "everyday", "groceries"],
  ["ECG POSTPAID SYNTH", "POS", -12000, "everyday", "energy"],
]);
