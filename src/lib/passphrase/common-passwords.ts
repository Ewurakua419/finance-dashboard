/**
 * Frequently used passwords and phrases, lower-case. Any passphrase equal to
 * one of these (ignoring case, spacing, punctuation, or digits/symbols at the
 * ends) is refused. A compact list drawn from widely published "most common
 * password" rankings plus finance- and UK-specific obvious choices.
 */
export const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  "password", "password1", "password123", "passw0rd", "p@ssword", "p@ssw0rd", "passwordpassword",
  "123456", "1234567", "12345678", "123456789", "1234567890", "12345678910", "123123", "111111", "000000",
  "qwerty", "qwerty123", "qwertyuiop", "asdfghjkl", "zxcvbnm", "1q2w3e4r", "1qaz2wsx", "qazwsx",
  "abc123", "abcdef", "abcdefgh", "abcd1234", "iloveyou", "letmein", "welcome", "welcome1", "admin",
  "administrator", "monkey", "dragon", "football", "baseball", "soccer", "cricket", "rugby", "master",
  "sunshine", "princess", "shadow", "superman", "batman", "trustno1", "starwars", "whatever", "freedom",
  "michael", "jennifer", "jordan", "hunter", "ranger", "buster", "thomas", "charlie", "robert", "daniel",
  "liverpool", "arsenal", "chelsea", "manchester", "manchesterunited", "tottenham", "everton",
  "london", "england", "scotland", "wales", "ghana", "accra", "kumasi", "britain", "unitedkingdom",
  "computer", "internet", "secret", "changeme", "default", "login", "access", "hello", "hellohello",
  "loveme", "lovely", "flower", "summer", "winter", "spring", "autumn", "january", "december",
  "money", "moneymoney", "finance", "finances", "budget", "budgeting", "savings", "household",
  "householdfinance", "mybank", "bank", "banking", "barclays", "lloyds", "hsbc", "natwest", "santander",
  "nationwide", "pension", "mortgage", "investment", "investing", "wealth", "rich", "cash", "pounds",
  "family", "familyfirst", "mychildren", "mykids", "children", "godisgood", "jesuslovesme", "blessed",
  "faith", "amen", "hallelujah", "prayer", "trustgod", "iloveyou2", "ilovemyfamily", "mypassword",
  "mysecret", "mysecretpassword", "letmeinplease", "openopen", "opensesame", "keepmesafe", "safe",
  "correcthorsebatterystaple", "correct horse battery staple", "thequickbrownfox",
  "thequickbrownfoxjumpsoverthelazydog", "iamthebest", "football1", "pokemon", "minecraft", "fortnite",
  "zaq12wsx", "asdf1234", "test", "test123", "testtest", "guest", "user", "root", "toor", "letmein123",
  "abc12345", "aa123456", "q1w2e3r4", "q1w2e3r4t5y6", "1q2w3e4r5t6y", "princess1", "sunshine1",
  "welcome123", "admin123", "password12", "password1234", "passwordpassword1", "qwertyqwerty",
]);
