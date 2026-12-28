/**
 * The bundled local payee dictionary (PRD §6.2): UK and Ghanaian payees and
 * the payment services between them, as whole-word aliases. It never leaves
 * the app, is never fetched, and is data, not code.
 *
 * Confidence:
 *  - "high": the name identifies the purpose well enough to categorise
 *    automatically (a water company, a supermarket chain, TV LICENCE).
 *  - "suggest": a reasonable broad category that the owner confirms
 *    (AMAZON could be anything; a shop called "… SHOP" is shopping at best).
 *
 * Money-transfer and mobile-money services are listed as SERVICES: they say
 * how money moved, never why (family support, your own account, a payment).
 * The longest matching alias wins, so "TESCO MOBILE" is a phone bill and
 * "UBER EATS" a takeaway. Every name here is a public business name; no
 * personal data.
 */

export type Confidence = "high" | "suggest";
export type Direction = "in" | "out";

export interface PayeeEntry {
  /** Built-in category key. */
  readonly key: string;
  readonly confidence: Confidence;
  readonly aliases: readonly string[];
  /** The direction the alias implies; money the other way is a refund (out entries) or no match (in entries). */
  readonly direction: Direction;
}

export interface ServiceEntry {
  readonly name: string;
  /** money-transfer and mobile-money: how money moved, never why; bank-or-lender: could be a repayment, a transfer or a payment; payment-intermediary: the merchant after it still counts. */
  readonly kind: "money-transfer" | "mobile-money" | "bank-or-lender" | "payment-intermediary";
  readonly aliases: readonly string[];
}

const e = (key: string, confidence: Confidence, aliases: string[], direction: Direction = "out"): PayeeEntry => ({ key, confidence, aliases, direction });

export const PAYEES: readonly PayeeEntry[] = [
  // ── Groceries ──
  e("groceries", "high", [
    "TESCO", "TESCO STORES", "TESCO EXPRESS", "TESCO EXTRA", "TESCO METRO", "SAINSBURYS", "J SAINSBURY", "SAINSBURY S", "SAINSBURYS S MKTS", "SAINSBURYS LOCAL",
    "ASDA", "ASDA STORES", "ASDA SUPERSTORE", "MORRISONS", "WM MORRISON", "WM MORRISONS", "ALDI", "ALDI STORES", "LIDL", "LIDL GB", "WAITROSE", "WAITROSE AND PARTNERS",
    "ICELAND", "ICELAND FOODS", "OCADO", "OCADO RETAIL", "CO OP FOOD", "COOP FOOD", "COOPERATIVE FOOD", "CO OPERATIVE FOOD", "CO OP GROUP FOOD", "SPAR", "NISA", "NISA LOCAL",
    "BUDGENS", "COSTCO", "COSTCO WHOLESALE", "FARMFOODS", "HERON FOODS", "BOOKER", "MAKRO", "ONE STOP", "LONDIS", "PREMIER STORES", "MARKS AND SPENCER SIMPLY FOOD",
    "M AND S SIMPLY FOOD", "M AND S FOOD", "AMAZON FRESH", "GETIR", "GORILLAS", "MILK AND MORE", "ABEL AND COLE", "RIVERFORD", "SUPERMARKET", "GROCERY", "GROCERIES",
    "GREENGROCER", "GREENGROCERS", "BUTCHER", "BUTCHERS", "FISHMONGER", "FISHMONGERS", "HALAL MEAT", "AFRICAN FOOD", "AFRICAN FOODS", "AFRICAN SUPERMARKET",
    "ASIAN SUPERMARKET", "CARIBBEAN FOOD", "WORLD FOODS", "POLISH DELI", "CASH AND CARRY", "SEE WOO", "WING YIP", "LOON FUNG", "TAJ STORES",
    // Ghana
    "SHOPRITE", "MAX MART", "MAXMART", "PALACE HYPERMARKET", "MARINA MALL SUPERMARKET", "KOALA SHOPPING CENTRE", "A LIFE SUPERMARKET", "CHINA MALL",
  ]),
  e("groceries", "suggest", ["FOODS", "FOOD STORE", "FOOD CENTRE", "MINI MARKET", "MINIMARKET", "OFF LICENCE", "CONVENIENCE STORE", "M AND S", "MARKS AND SPENCER", "CO OP", "COOP"]),
  // ── Household bills ──
  e("water", "high", [
    "SOUTH EAST WATER", "THAMES WATER", "AFFINITY WATER", "SEVERN TRENT", "SEVERN TRENT WATER", "ANGLIAN WATER", "UNITED UTILITIES", "YORKSHIRE WATER", "SOUTHERN WATER",
    "WESSEX WATER", "SES WATER", "SUTTON AND EAST SURREY WATER", "SOUTH WEST WATER", "NORTHUMBRIAN WATER", "ESSEX AND SUFFOLK WATER", "WELSH WATER", "DWR CYMRU",
    "SCOTTISH WATER", "BRISTOL WATER", "PORTSMOUTH WATER", "SOUTH STAFFS WATER", "CAMBRIDGE WATER", "HAFREN DYFRDWY", "GWCL", "GHANA WATER", "GHANA WATER COMPANY",
  ]),
  e("energy", "high", [
    "BRITISH GAS", "EDF", "EDF ENERGY", "E ON", "EON", "E ON NEXT", "EON NEXT", "OCTOPUS ENERGY", "OVO", "OVO ENERGY", "SCOTTISH POWER", "SSE", "SSE ENERGY",
    "SHELL ENERGY", "BULB", "BULB ENERGY", "UTILITA", "SO ENERGY", "OUTFOX THE MARKET", "OCTOPUS", "NPOWER", "GOOD ENERGY", "ECOTRICITY", "CO OPERATIVE ENERGY",
    "SPARK ENERGY", "AVRO ENERGY", "BRITISH GAS EVOLVE", "CALOR GAS", "FLOGAS",
    "ELECTRICITY COMPANY OF GHANA", "ECG POSTPAID", "ECG PREPAID", "NEDCO",
  ]),
  e("energy", "suggest", ["ECG"]),
  e("telecoms", "high", [
    "EE", "EE LIMITED", "EE LTD", "BT", "BT GROUP", "BRITISH TELECOM", "BT PLC", "VIRGIN MEDIA", "VIRGIN MOBILE", "O2", "TELEFONICA", "TELEFONICA UK", "VODAFONE", "VODAFONE LTD",
    "THREE MOBILE", "HUTCHISON 3G", "H3G", "TALKTALK", "TALK TALK", "PLUSNET", "GIFFGAFF", "LEBARA", "LYCAMOBILE", "LYCA MOBILE", "TESCO MOBILE", "ID MOBILE", "SMARTY",
    "HYPEROPTIC", "COMMUNITY FIBRE", "SKY MOBILE", "SHELL ENERGY BROADBAND", "VOXI", "LIFE MOBILE", "ASDA MOBILE", "KCOM", "ZEN INTERNET", "GIGACLEAR", "TRUESPEED",
    "MTN AIRTIME", "MTN BUNDLE", "MTN GHANA", "AIRTELTIGO", "TELECEL", "VODAFONE GHANA",
  ]),
  e("tv-licence", "high", ["TV LICENCE", "TV LICENSING", "TVLICENCE", "TV LICENCE MBP", "TV LIC"]),
  e("tv-streaming", "high", [
    "SKY", "SKY DIGITAL", "SKY UK", "NETFLIX", "DISNEY PLUS", "DISNEYPLUS", "NOW TV", "NOWTV", "AMAZON PRIME", "PRIME VIDEO", "APPLE TV", "PARAMOUNT PLUS", "BRITBOX",
    "DAZN", "TNT SPORTS", "BT SPORT", "DISCOVERY PLUS", "YOUTUBE PREMIUM", "DSTV", "GOTV", "MULTICHOICE", "SHOWMAX", "STARTIMES",
  ]),
  // ── Housing ──
  e("council-tax", "high", ["COUNCIL TAX", "CTAX"]),
  e("rent", "suggest", ["RENT", "LETTING", "LETTINGS", "OPENRENT", "LANDLORD", "HOUSING ASSOCIATION"]),
  e("home-maintenance", "suggest", ["PLUMBING", "PLUMBER", "ELECTRICIAN", "ROOFING", "BUILDERS", "HANDYMAN", "BOILER", "CHECKATRADE", "HOMESERVE"]),
  // ── Transport ──
  e("public-transport", "high", [
    "TFL", "TFL TRAVEL", "TFL TRAVEL CH", "TRANSPORT FOR LONDON", "TRAINLINE", "THETRAINLINE", "NATIONAL RAIL", "GWR", "GREAT WESTERN RAILWAY", "SOUTHERN RAILWAY",
    "SOUTH WESTERN RAILWAY", "SWR", "AVANTI", "AVANTI WEST COAST", "LNER", "THAMESLINK", "GREATER ANGLIA", "SOUTHEASTERN", "CHILTERN RAILWAYS", "NORTHERN TRAINS",
    "CROSSCOUNTRY", "TRANSPENNINE", "SCOTRAIL", "MERSEYRAIL", "NATIONAL EXPRESS", "MEGABUS", "STAGECOACH", "ARRIVA", "FIRST BUS", "GO AHEAD", "OYSTER", "EUROSTAR",
    "VIP JEOUN", "METRO MASS",
  ]),
  e("public-transport", "suggest", ["STC"]),
  e("taxis", "high", ["UBER", "UBER TRIP", "BOLT", "BOLT EU", "ADDISON LEE", "FREENOW", "FREE NOW", "GETT", "VERIFIED CARS", "YANGO", "TAXI", "TAXIS", "CABS", "MINICAB"]),
  e("fuel", "high", [
    "SHELL", "ESSO", "TEXACO", "BP CONNECT", "BP EXPRESS", "BP SERVICE", "JET PETROL", "GULF", "MOTO", "WELCOME BREAK", "ROADCHEF", "TESCO PETROL", "SAINSBURYS PETROL",
    "ASDA PETROL", "MORRISONS PETROL", "MFG", "MOTOR FUEL", "EG GROUP", "PETROL", "FILLING STATION", "GOIL", "TOTALENERGIES", "STAR OIL", "ALLIED OIL",
  ]),
  e("car-costs", "high", [
    "DVLA", "DVLA VEHICLE TAX", "VEHICLE TAX", "RINGGO", "PAYBYPHONE", "PAY BY PHONE", "NCP", "JUSTPARK", "APCOA", "EURO CAR PARKS", "DART CHARGE", "CONGESTION CHARGE",
    "ULEZ", "PARKING", "CAR PARK", "KWIK FIT", "HALFORDS", "ATS EUROMASTER", "NATIONAL TYRES", "MOT", "CAR WASH", "AA MEMBERSHIP", "RAC", "GREEN FLAG",
  ]),
  // ── Food out ──
  e("eating-out", "high", [
    "MCDONALDS", "MCDONALD S", "KFC", "NANDOS", "GREGGS", "COSTA", "COSTA COFFEE", "STARBUCKS", "PRET", "PRET A MANGER", "PIZZA EXPRESS", "DOMINOS", "DOMINOS PIZZA",
    "PIZZA HUT", "PAPA JOHNS", "WAGAMAMA", "DELIVEROO", "JUST EAT", "JUSTEAT", "UBER EATS", "UBEREATS", "LEON", "FIVE GUYS", "BURGER KING", "SUBWAY", "TIM HORTONS",
    "CAFFE NERO", "WETHERSPOON", "JD WETHERSPOON", "TOBY CARVERY", "FRANKIE AND BENNYS", "ZIZZI", "ASK ITALIAN", "PREZZO", "BELLA ITALIA", "WAHACA", "ITSU", "YO SUSHI",
    "TORTILLA", "CHIPOTLE", "BURGER AND LOBSTER", "HONEST BURGERS", "WINGSTOP", "POPEYES", "TACO BELL", "HARVESTER", "BEEFEATER", "BREWERS FAYRE", "PIZZA INN",
    "CHICKEN INN", "PAPAYE", "STARBITES", "BOLT FOOD",
  ]),
  e("eating-out", "suggest", ["RESTAURANT", "CAFE", "COFFEE", "TAKEAWAY", "TAKE AWAY", "GRILL", "PIZZA", "PIZZERIA", "BISTRO", "BRASSERIE", "DINER", "CANTEEN", "PUB", "BAR AND GRILL", "CHOP BAR", "KEBAB", "CHIPPY", "FISH AND CHIPS", "BAKERY"]),
  // ── Health ──
  e("health", "high", [
    "PHARMACY", "CHEMIST", "LLOYDS PHARMACY", "LLOYDSPHARMACY", "WELL PHARMACY", "ROWLANDS PHARMACY", "SUPERDRUG PHARMACY", "BOOTS PHARMACY", "DENTAL", "DENTIST",
    "DENTAL PRACTICE", "OPTICIAN", "OPTICIANS", "SPECSAVERS", "VISION EXPRESS", "NHS PRESCRIPTION", "NHSBSA", "NHS BSA", "PHYSIO", "PHYSIOTHERAPY", "NHIS",
  ]),
  e("health", "suggest", ["BOOTS", "SUPERDRUG", "CLINIC", "SURGERY", "HOSPITAL", "MEDICAL", "HEALTHCARE"]),
  // ── Insurance ──
  e("insurance", "high", [
    "DIRECT LINE", "ADMIRAL", "ADMIRAL INSURANCE", "AXA INSURANCE", "LV", "LV INSURANCE", "LIVERPOOL VICTORIA", "CHURCHILL", "HASTINGS DIRECT", "VITALITY", "BUPA",
    "ZURICH", "AGEAS", "ESURE", "MORE THAN", "SAGA INSURANCE", "PETPLAN", "AVIVA INSURANCE", "ROYAL LONDON", "LEGAL AND GENERAL INSURANCE", "SIMPLY HEALTH", "SIMPLYHEALTH",
    "INSURANCE", "ASSURANCE", "COVEA", "1ST CENTRAL", "FIRST CENTRAL", "TESCO BANK INSURANCE", "ENTERPRISE LIFE", "STARLIFE", "SIC INSURANCE", "GLICO",
  ]),
  e("insurance", "suggest", ["AVIVA", "AXA", "LEGAL AND GENERAL", "SCOTTISH WIDOWS"]),
  // ── Children and education ──
  e("childcare", "high", ["NURSERY", "NURSERIES", "CHILDMINDER", "CHILDCARE", "BRIGHT HORIZONS", "BUSY BEES", "KIDS PLANET", "AFTER SCHOOL CLUB", "BREAKFAST CLUB", "HOLIDAY CLUB"]),
  e("education", "high", [
    "PARENTPAY", "PARENT PAY", "SCHOOLMONEY", "SCOPAY", "SCHOOL GATEWAY", "ARBOR", "SCHOOL FEES", "TUITION", "TUITION FEES", "UNIVERSITY", "STUDENT ACCOMMODATION",
    "EXAM FEES", "UCAS", "WAEC",
  ]),
  e("education", "suggest", ["SCHOOL", "ACADEMY", "COLLEGE", "TUTOR", "TUTORING", "TUTORS", "BOOKSHOP", "WATERSTONES"]),
  // ── Shopping ──
  e("shopping", "high", ["ARGOS", "JOHN LEWIS", "TK MAXX", "TKMAXX", "THE RANGE", "WILKO", "POUNDLAND", "B AND M", "HOME BARGAINS", "WHSMITH", "WH SMITH", "MELCOM", "GAME STORES", "POUNDSTRETCHER"]),
  e("shopping", "suggest", ["AMAZON", "AMAZON CO UK", "AMZN", "AMZN MKTP", "AMAZON MARKETPLACE", "EBAY", "ETSY", "TEMU", "SHEIN", "ALIEXPRESS", "SHOP", "STORE", "STORES", "MART", "MARKET", "BOUTIQUE", "TRADING", "ENTERPRISE", "ENTERPRISES"]),
  e("clothing", "high", ["PRIMARK", "NEXT RETAIL", "NEXT DIRECTORY", "H AND M", "HM", "ZARA", "UNIQLO", "ASOS", "BOOHOO", "MATALAN", "NEW LOOK", "RIVER ISLAND", "FAT FACE", "CLARKS", "SCHUH", "JD SPORTS", "SPORTS DIRECT", "DECATHLON", "MONSOON", "WHITE STUFF", "SEASALT", "M AND S CLOTHING"]),
  e("home-goods", "high", ["IKEA", "B AND Q", "WICKES", "SCREWFIX", "TOOLSTATION", "DUNELM", "HOMEBASE", "WAYFAIR", "HOBBYCRAFT", "LAKELAND", "ROBERT DYAS", "WYEVALE", "DOBBIES", "BLUE DIAMOND", "THE WORKS"]),
  e("electronics", "high", ["CURRYS", "CURRYS PC WORLD", "APPLE STORE", "APPLE RETAIL", "SAMSUNG", "CEX", "AO COM", "RICHER SOUNDS", "MAPLIN", "GAME DIGITAL", "SMYTHS"]),
  e("leisure", "high", ["ODEON", "CINEWORLD", "EVERYMAN", "PICTUREHOUSE", "TICKETMASTER", "SEE TICKETS", "EVENTBRITE", "VUE ENTERTAINMENT", "MERLIN", "NATIONAL TRUST", "ENGLISH HERITAGE", "SILVERBIRD"]),
  e("subscriptions", "high", [
    "SPOTIFY", "APPLE COM BILL", "APPLE COM", "ITUNES", "GOOGLE PLAY", "GOOGLE STORAGE", "GOOGLE ONE", "YOUTUBE", "AUDIBLE", "KINDLE UNLIMITED", "MICROSOFT", "MICROSOFT 365",
    "ADOBE", "DROPBOX", "ICLOUD", "PUREGYM", "PURE GYM", "THE GYM", "THE GYM GROUP", "DAVID LLOYD", "NUFFIELD HEALTH", "ANYTIME FITNESS", "VIRGIN ACTIVE", "BETTER GYM",
    "EVERYONE ACTIVE", "PLAYSTATION", "XBOX", "NINTENDO", "STEAM", "PATREON", "CHATGPT", "OPENAI", "CANVA", "DUOLINGO",
  ]),
  e("clothing", "suggest", ["NEXT", "GAP"]),
  e("leisure", "suggest", ["ZOO", "BOWLING", "SPA", "VUE CINEMA", "SKY BET", "SKYBET", "BET365", "PADDY POWER", "WILLIAM HILL", "LADBROKES", "CORAL", "BETFAIR", "BETWAY", "SPORTYBET", "BETPAWA", "NATIONAL LOTTERY", "CAMELOT", "LOTTERY"]),
  e("subscriptions", "suggest", ["GYM", "FITNESS", "MEMBERSHIP", "SUBSCRIPTION", "LEISURE CENTRE"]),
  e("personal-care", "high", ["HAIRDRESSER", "HAIRDRESSERS", "BARBER", "BARBERS", "SALON", "BEAUTY SALON", "NAIL BAR", "THE BODY SHOP", "LUSH"]),
  // ── Travel ──
  e("travel", "high", [
    "BRITISH AIRWAYS", "EASYJET", "RYANAIR", "JET2", "JET2 HOLIDAYS", "TUI", "WIZZ AIR", "VIRGIN ATLANTIC", "KLM", "AIR FRANCE", "LUFTHANSA", "EMIRATES", "QATAR AIRWAYS",
    "TURKISH AIRLINES", "ETHIOPIAN AIRLINES", "KENYA AIRWAYS", "AFRICA WORLD AIRLINES", "ROYAL AIR MAROC", "BRUSSELS AIRLINES", "AIRBNB", "BOOKING COM", "EXPEDIA",
    "HOTELS COM", "PREMIER INN", "TRAVELODGE", "HOLIDAY INN", "HILTON", "MARRIOTT", "IBIS", "LASTMINUTE COM", "LOVEHOLIDAYS", "ON THE BEACH", "SKYSCANNER",
    "HEATHROW", "GATWICK", "AIRWAYS", "AIRLINES", "AIRLINE", "HOTEL", "HOTELS", "HOSTEL", "VISA APPLICATION", "VFS GLOBAL", "TLSCONTACT",
  ]),
  // ── Giving and support ──
  e("giving-charity", "high", [
    "OXFAM", "BRITISH RED CROSS", "RED CROSS", "CANCER RESEARCH", "CANCER RESEARCH UK", "MACMILLAN", "MACMILLAN CANCER", "SAVE THE CHILDREN", "UNICEF", "NSPCC", "RSPCA",
    "BRITISH HEART FOUNDATION", "TEARFUND", "CHRISTIAN AID", "COMPASSION UK", "WORLD VISION", "SAMARITANS PURSE", "BARNARDOS", "MARIE CURIE",
    "AGE UK", "ALZHEIMERS SOCIETY", "WATERAID", "ACTIONAID", "PLAN INTERNATIONAL", "MEDECINS SANS FRONTIERES", "MSF", "ISLAMIC RELIEF", "MUSLIM AID", "CAFOD",
    "SALVATION ARMY", "JUSTGIVING", "JUST GIVING", "CAF", "CAF DONATE", "CHARITIES AID FOUNDATION", "GIVE AS YOU EARN", "ENTHUSE", "DONATION", "DONATIONS", "CHARITY",
  ]),
  e("giving-charity", "suggest", ["MIND", "SHELTER", "FOUNDATION", "TRUST FUND", "APPEAL", "GOFUNDME", "GO FUND ME"]),
  e("giving-church", "high", [
    "CHURCH", "TITHE", "TITHES", "OFFERING", "OFFERINGS", "PARISH", "CATHEDRAL", "MINISTRIES", "TABERNACLE", "ASSEMBLIES OF GOD", "PENTECOST",
    "METHODIST", "PRESBYTERIAN", "ANGLICAN", "BAPTIST", "CATHOLIC", "DIOCESE", "MOSQUE", "MASJID", "GURDWARA", "SYNAGOGUE", "ZAKAT", "SADAQAH", "STEWARDSHIP",
  ]),
  e("giving-church", "suggest", ["CHAPEL", "MINISTRY", "TEMPLE"]),
  // ── Tax ──
  e("income-tax", "high", ["HMRC", "HM REVENUE", "HMRC SELF ASSESSMENT", "HMRC SA", "HMRC NDDS", "GHANA REVENUE AUTHORITY"]),
  e("income-tax", "suggest", ["GRA"]),
  // ── Debt ──
  e("mortgage-payment", "high", ["MORTGAGE", "MORTGAGE PAYMENT", "MORTGAGES"]),
  e("bnpl", "suggest", ["KLARNA", "CLEARPAY", "LAYBUY", "ZILCH", "PAYPAL PAY IN 3", "PAYPAL CREDIT"]),
  e("loan-repayment", "suggest", ["LOAN", "LOAN REPAYMENT", "STUDENT LOANS COMPANY", "SLC", "ZOPA", "NOVUNA", "TOTALSA"]),
  // ── Savings and investments ──
  e("investment-contribution", "high", [
    "VANGUARD", "VANGUARD ASSET", "HARGREAVES LANSDOWN", "AJ BELL", "TRADING 212", "TRADING212", "FREETRADE", "NUTMEG", "MONEYFARM", "INTERACTIVE INVESTOR", "WEALTHIFY",
    "INVESTENGINE", "BESTINVEST", "FIDELITY INTERNATIONAL", "FIDELITY ISA", "STOCKS AND SHARES ISA", "ETORO", "DATABANK", "IC SECURITIES",
  ]),
  e("investment-contribution", "suggest", ["ISA", "INVEST", "INVESTMENT", "INVESTMENTS", "SHARES", "STOCKS", "MONEYBOX"]),
  e("pension-contribution", "high", ["PENSIONBEE", "PENSION BEE", "SIPP", "PERSONAL PENSION"]),
  e("savings", "suggest", ["CHIP", "PLUM", "MARCUS", "SAVINGS", "SAVINGS POT", "SUSU"]),
  // ── Income (money in) ──
  e("salary", "suggest", ["SALARY", "SALARIES", "PAYROLL", "WAGES", "WAGE", "NET PAY"], "in"),
  e("benefits", "high", ["CHILD BENEFIT", "HMRC CHB", "HMRC CHILD BENEFIT", "DWP", "UNIVERSAL CREDIT", "TAX CREDITS", "HMRC TC", "PIP", "CARERS ALLOWANCE", "STATE PENSION"], "in"),
  e("pension-income", "suggest", ["PENSION", "ANNUITY"], "in"),
  e("interest-dividends", "high", ["INTEREST PAID", "GROSS INTEREST", "CREDIT INTEREST", "INTEREST EARNED", "DIVIDEND", "DIVIDENDS"], "in"),
  e("rental-income", "suggest", ["RENT RECEIVED", "RENTAL INCOME"], "in"),
  e("reimbursement", "suggest", ["EXPENSES", "EXPENSE CLAIM", "REIMBURSEMENT", "REFUND OF EXPENSES"], "in"),
  e("refund", "suggest", ["REFUND", "REFUNDS", "RETURN", "CHARGEBACK"], "in"),
  // ── Interest and charges (money out) ──
  e("interest-charges", "high", [
    "INTEREST CHARGED", "INTEREST CHARGE", "OVERDRAFT INTEREST", "OVERDRAFT FEE", "OVERDRAFT FEES", "ARRANGED OVERDRAFT", "UNARRANGED OVERDRAFT", "ACCOUNT FEE", "MONTHLY ACCOUNT FEE",
    "MONTHLY FEE", "NON STERLING TRANSACTION FEE", "NON STERLING FEE", "FOREIGN TRANSACTION FEE", "LATE PAYMENT FEE", "LATE FEE", "OVERLIMIT FEE", "OVER LIMIT FEE",
    "CASH ADVANCE FEE", "CASH FEE", "RETURNED PAYMENT FEE", "PURCHASE INTEREST", "CASH INTEREST", "BALANCE TRANSFER FEE", "ANNUAL FEE", "SERVICE CHARGE",
  ]),
  // ── Cash ──
  e("cash-withdrawal", "high", ["CASH WITHDRAWAL", "CASHPOINT", "ATM", "LINK ATM", "NOTEMACHINE", "CARDTRONICS", "EURONET", "CASH MACHINE"]),
];

/**
 * Services and banks: a match on one never gives a purpose. "Revolut",
 * "Monzo" and "PayPal" are listed as intermediaries: the merchant named after
 * them (PAYPAL *NETFLIX) still decides.
 */
export const SERVICES: readonly ServiceEntry[] = [
  { name: "WorldRemit", kind: "money-transfer", aliases: ["WORLDREMIT", "WORLD REMIT"] },
  { name: "Remitly", kind: "money-transfer", aliases: ["REMITLY"] },
  { name: "MoneyGram", kind: "money-transfer", aliases: ["MONEYGRAM", "MONEY GRAM"] },
  { name: "Western Union", kind: "money-transfer", aliases: ["WESTERN UNION", "WU"] },
  { name: "Wise", kind: "money-transfer", aliases: ["WISE", "WISE PAYMENTS", "TRANSFERWISE", "TRANSFER WISE"] },
  { name: "LemFi", kind: "money-transfer", aliases: ["LEMFI", "LEMONADE FINANCE"] },
  { name: "TapTap Send", kind: "money-transfer", aliases: ["TAPTAP SEND", "TAPTAPSEND", "TAP TAP SEND"] },
  { name: "Sendwave", kind: "money-transfer", aliases: ["SENDWAVE"] },
  { name: "Azimo", kind: "money-transfer", aliases: ["AZIMO"] },
  { name: "Ria", kind: "money-transfer", aliases: ["RIA MONEY TRANSFER", "RIA FINANCIAL"] },
  { name: "Xoom", kind: "money-transfer", aliases: ["XOOM"] },
  { name: "Paysend", kind: "money-transfer", aliases: ["PAYSEND"] },
  { name: "Afriex", kind: "money-transfer", aliases: ["AFRIEX"] },
  { name: "Zeepay", kind: "money-transfer", aliases: ["ZEEPAY"] },
  { name: "NALA", kind: "money-transfer", aliases: ["NALA", "NALA MONEY"] },
  { name: "Small World", kind: "money-transfer", aliases: ["SMALL WORLD", "SMALLWORLD"] },
  { name: "Skrill", kind: "money-transfer", aliases: ["SKRILL"] },
  { name: "Revolut", kind: "bank-or-lender", aliases: ["REVOLUT"] },
  { name: "PayPal", kind: "payment-intermediary", aliases: ["PAYPAL", "PP"] },
  { name: "Monzo", kind: "bank-or-lender", aliases: ["MONZO"] },
  { name: "MTN Mobile Money", kind: "mobile-money", aliases: ["MTN MOMO", "MOMO", "MTN MOBILE MONEY", "MOBILE MONEY"] },
  { name: "Telecel Cash", kind: "mobile-money", aliases: ["TELECEL CASH", "VODAFONE CASH"] },
  { name: "AirtelTigo Money", kind: "mobile-money", aliases: ["AIRTELTIGO MONEY", "AT MONEY", "TIGO CASH"] },
  { name: "G-Money", kind: "mobile-money", aliases: ["G MONEY", "GMONEY"] },
  { name: "Hubtel", kind: "payment-intermediary", aliases: ["HUBTEL"] },
  { name: "ExpressPay", kind: "payment-intermediary", aliases: ["EXPRESSPAY"] },
  { name: "SumUp", kind: "payment-intermediary", aliases: ["SUMUP", "SUM UP"] },
  { name: "Zettle", kind: "payment-intermediary", aliases: ["ZETTLE", "IZETTLE"] },
  { name: "Square", kind: "payment-intermediary", aliases: ["SQ"] },
  { name: "Google Pay", kind: "payment-intermediary", aliases: ["GOOGLE PAY", "GPAY"] },
  { name: "Apple Pay", kind: "payment-intermediary", aliases: ["APPLE PAY"] },
  // Banks and lenders: a payment to one could be a card repayment, a transfer to your own account or a loan payment.
  { name: "Tesco Bank", kind: "bank-or-lender", aliases: ["TESCO BANK", "TESCO CREDIT CARD", "TESCO CC"] },
  { name: "Sainsbury's Bank", kind: "bank-or-lender", aliases: ["SAINSBURYS BANK", "SAINSBURYS CC"] },
  { name: "M&S Bank", kind: "bank-or-lender", aliases: ["M AND S BANK", "MARKS AND SPENCER FINANCIAL", "M AND S FINANCIAL"] },
  { name: "John Lewis Finance", kind: "bank-or-lender", aliases: ["JOHN LEWIS FINANCE", "JOHN LEWIS FINANCIAL", "JOHN LEWIS PARTNERSHIP CARD"] },
  { name: "Asda Money", kind: "bank-or-lender", aliases: ["ASDA MONEY"] },
  { name: "Post Office Money", kind: "bank-or-lender", aliases: ["POST OFFICE MONEY"] },
  { name: "Barclaycard", kind: "bank-or-lender", aliases: ["BARCLAYCARD", "BARCLAYS", "BARCLAYS BANK"] },
  { name: "American Express", kind: "bank-or-lender", aliases: ["AMEX", "AMERICAN EXPRESS"] },
  { name: "Lloyds", kind: "bank-or-lender", aliases: ["LLOYDS", "LLOYDS BANK", "LLOYDS TSB"] },
  { name: "HSBC", kind: "bank-or-lender", aliases: ["HSBC", "HSBC UK", "FIRST DIRECT"] },
  { name: "NatWest", kind: "bank-or-lender", aliases: ["NATWEST", "RBS", "ROYAL BANK OF SCOTLAND"] },
  { name: "Santander", kind: "bank-or-lender", aliases: ["SANTANDER"] },
  { name: "Halifax", kind: "bank-or-lender", aliases: ["HALIFAX", "BANK OF SCOTLAND"] },
  { name: "Nationwide", kind: "bank-or-lender", aliases: ["NATIONWIDE", "NATIONWIDE BS"] },
  { name: "Capital One", kind: "bank-or-lender", aliases: ["CAPITAL ONE"] },
  { name: "MBNA", kind: "bank-or-lender", aliases: ["MBNA"] },
  { name: "Vanquis", kind: "bank-or-lender", aliases: ["VANQUIS"] },
  { name: "Aqua", kind: "bank-or-lender", aliases: ["AQUA CARD"] },
  { name: "Starling", kind: "bank-or-lender", aliases: ["STARLING", "STARLING BANK"] },
  { name: "Metro Bank", kind: "bank-or-lender", aliases: ["METRO BANK"] },
  { name: "TSB", kind: "bank-or-lender", aliases: ["TSB"] },
  { name: "Virgin Money", kind: "bank-or-lender", aliases: ["VIRGIN MONEY"] },
  { name: "Co-operative Bank", kind: "bank-or-lender", aliases: ["CO OPERATIVE BANK", "COOPERATIVE BANK"] },
  { name: "GCB Bank", kind: "bank-or-lender", aliases: ["GCB", "GCB BANK"] },
  { name: "Ecobank", kind: "bank-or-lender", aliases: ["ECOBANK"] },
  { name: "Stanbic", kind: "bank-or-lender", aliases: ["STANBIC"] },
  { name: "Absa", kind: "bank-or-lender", aliases: ["ABSA"] },
  { name: "Fidelity Bank Ghana", kind: "bank-or-lender", aliases: ["FIDELITY BANK"] },
  { name: "CalBank", kind: "bank-or-lender", aliases: ["CALBANK", "CAL BANK"] },
  { name: "Standard Chartered", kind: "bank-or-lender", aliases: ["STANDARD CHARTERED", "STANCHART"] },
];
