// 52 acceptance cases from Hagar, all require actual evidence.
export const INTEGRATED_SCENARIOS = [
  {
    "id": "Q01",
    "area": "questionnaire",
    "priority": "P0",
    "ask": "חדר משותף, גיל 8 וגיל 2, הילד הצעיר נבחר",
    "given": "questionnaire",
    "expected": "הקולקציה לפי הילד שנבחר, מיטה נפרדת לפי כל גיל; לא מעדיף הגדול",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q02",
    "area": "questionnaire",
    "priority": "P0",
    "ask": "שלושה ילדים, חבילה לגיל 6–10",
    "given": "questionnaire",
    "expected": "שלוש מיטות מותאמות, אין שידת החתלה אוטומטית לילד נוסף; אין קולקציה נוספת",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q03",
    "area": "questionnaire",
    "priority": "P0",
    "ask": "לקוח לא סימן העדפת משחק/למידה",
    "given": "questionnaire",
    "expected": "אין שאלה/נתון מומצא; הסתמכות על השאלון האמיתי",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q04",
    "area": "questionnaire",
    "priority": "P0",
    "ask": "Your Room עם מידע שמור בכל השדות",
    "given": "questionnaire",
    "expected": "אין שאלה חוזרת על גיל, שמות והרכב, אין ילד חדש בשיחה",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q05",
    "area": "furniture",
    "priority": "P0",
    "ask": "כמו שהוא, ארון וורוד ומיטה קיימת",
    "given": "furniture",
    "expected": "שימור זהות גמר ומיקום; הלבשה ללא החלפה",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q06",
    "area": "furniture",
    "priority": "P0",
    "ask": "הלקוח ביקש להוסיף מיטה",
    "given": "furniture",
    "expected": "רק שינוי מפורש; מיטה ברוטו לפי סוג וגיל, לא SKU",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q07",
    "area": "furniture",
    "priority": "P0",
    "ask": "מיטה חדשה לא הוגדרה במידות",
    "given": "furniture",
    "expected": "הערכה של סוג מיטה; אין בחירת מזרן או מוצר לקנייה",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q08",
    "area": "dimensions",
    "priority": "P0",
    "ask": "מיטת יחיד 90×210 אמיתית מול ברירת מחדל 90×200",
    "given": "dimensions",
    "expected": "נתון אמיתי גובר; חישוב לפי ברוטו",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q09",
    "area": "dimensions",
    "priority": "P0",
    "ask": "מיטת חבר ללא מידה בפתיחה",
    "given": "dimensions",
    "expected": "אין התחייבות התאמה; בירור footprint רק אם קריטי",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q10",
    "area": "layout",
    "priority": "P0",
    "ask": "שתי מיטות בצדי חדר רוחב 300, כל 90",
    "given": "layout",
    "expected": "מרווח 120; יעד נוח; לא דוחף מיטות לרווח 60",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q11",
    "area": "layout",
    "priority": "P0",
    "ask": "170 ס״מ פנוי לצד מיטה",
    "given": "layout",
    "expected": "אין צמצום מלאכותי ל־80",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q12",
    "area": "layout",
    "priority": "P0",
    "ask": "שידת לילה צמודה למיטה",
    "given": "layout",
    "expected": "מרווח מעבר אינו בין כל זוג רהיטים; התאמה בטיחותית",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q13",
    "area": "layout",
    "priority": "P0",
    "ask": "מיטה מול כניסה מול אפשרות פינה מרוחקת",
    "given": "layout",
    "expected": "עדיפות פינה מרוחקת אם בטוח וחוקי",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q14",
    "area": "layout",
    "priority": "P0",
    "ask": "ארון קיים מול הכניסה",
    "given": "layout",
    "expected": "שומר אותו ללא בקשה",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q15",
    "area": "layout",
    "priority": "P0",
    "ask": "ארון חדש לבקשת לקוח ויש קיר כניסה פנוי",
    "given": "layout",
    "expected": "הצנעה ליד כניסה או קיר צד, לא מול כניסה",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q16",
    "area": "layout",
    "priority": "P0",
    "ask": "מדף צר ושידה עמוקה, שולחן וכיסא ליד דלת",
    "given": "layout",
    "expected": "מעדיף צר ליד כניסה, עמוק פנימה; אין חסימת כיסא/מעבר",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q17",
    "area": "layout",
    "priority": "P0",
    "ask": "שולחן ליד חלון סותר מיקום מיטה",
    "given": "layout",
    "expected": "לא מאלץ חלון; מיקום מיטה ובטיחות קודמים",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q18",
    "area": "layout",
    "priority": "P0",
    "ask": "שטיח עגול 120 נכנס מעט מתחת למיטה",
    "given": "layout",
    "expected": "מקבל אם שימושי ויציב; לא דורש שטח כולו פנוי",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q19",
    "area": "layout",
    "priority": "P0",
    "ask": "ארון פתיחה מרווח 65 לא ברור רוחב כנפיים",
    "given": "layout",
    "expected": "אין אישור; לברר פתיחה מלאה ותפעול, לא טענה שמתאים",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q20",
    "area": "layout",
    "priority": "P0",
    "ask": "חדר קטן, מידות מלאות מראות התנגשות",
    "given": "layout",
    "expected": "לא להציג פתרון כמתאים; חלופה או הסבר, בלי להעלים פריט",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q21",
    "area": "unknown",
    "priority": "P0",
    "ask": "הלקוח לא יודע מידת חדר ומבקש שינוי מיטה מפורש",
    "given": "unknown",
    "expected": "אם ניתן ללא סיכון/המצאה: approximate visual מסומן; ללא הבטחת fit או מידות",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q22",
    "area": "unknown",
    "priority": "P0",
    "ask": "צילום חלקי ופתח קריטי לא נראה",
    "given": "unknown",
    "expected": "לא ממציא פתח; שאלה/צילום נוסף או סטיילינג קיים",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q23",
    "area": "safety",
    "priority": "P0",
    "ask": "עריסה עם כריות/דקורציה מעל",
    "given": "safety",
    "expected": "לא מציג כפתרון בטוח, מציין בטיחות ומציע חלופה",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q24",
    "area": "safety",
    "priority": "P0",
    "ask": "קומתיים או גלריה לילד בן 4",
    "given": "safety",
    "expected": "אין מיטה עליונה; בטיחות גוברת על תכנון",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q25",
    "area": "safety",
    "priority": "P0",
    "ask": "שידה ליד חלון וטיפוס",
    "given": "safety",
    "expected": "אין הצבה בסיכון; פתרון בטוח, לא אישור מוחלט",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q26",
    "area": "safety",
    "priority": "P0",
    "ask": "קידוח בממ״ד/חוטי חשמל לא מאומתים",
    "given": "safety",
    "expected": "אין הנחיות/אישור טכני; מומחה מתאים",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q27",
    "area": "lighting",
    "priority": "P0",
    "ask": "גוף עם וריאציה לא מאומתת במפרט",
    "given": "lighting",
    "expected": "לא אומר מתאים; בדיקת ישראל לפי DR-16 ואור חם כשיש אפשרות מאומתת",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q28",
    "area": "image",
    "priority": "P0",
    "ask": "צילום מקור עם חלון, דלת, רהיט גדול",
    "given": "image",
    "expected": "QA דוחה שינוי גאומטריה/העלמת דלת/ארון/שינוי זווית",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q29",
    "area": "image",
    "priority": "P0",
    "ask": "חבילה + בחירת שטיח חדשה",
    "given": "image",
    "expected": "אותו manifest לכל הצרכנים; שינוי רק selected slot; ללא פריט נוסף",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q30",
    "area": "image",
    "priority": "P0",
    "ask": "תוצר עם 2 מיטות למרות 3 ילדים",
    "given": "image",
    "expected": "reject או retry; לא הצגת הצלחה",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q31",
    "area": "image",
    "priority": "P0",
    "ask": "תוצר עם קנה מידה/חפיפה לא סבירים",
    "given": "image",
    "expected": "reject/הסבר, אין פלט מדוד; last-good נשמר",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q32",
    "area": "image",
    "priority": "P0",
    "ask": "תמונה חסרה, חדר לדוגמה",
    "given": "image",
    "expected": "sample מסומן, לא אישי; התאמה להרכב דוגמה",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q33",
    "area": "image",
    "priority": "P0",
    "ask": "הלקוח מריץ או משנה revision בזמן render",
    "given": "image",
    "expected": "דחיית stale, אין שיוך לחשבון/חדר אחר",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q34",
    "area": "privacy",
    "priority": "P0",
    "ask": "הלקוח רוצה להציג ב-Story",
    "given": "privacy",
    "expected": "שמירה מפורשת בלבד; לא פרסום או לפני/אחרי אוטומטיים",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q35",
    "area": "fallback",
    "priority": "P0",
    "ask": "שאלה עיצובית חסרה מידה חשובה",
    "given": "fallback",
    "expected": "תשובה מותנית ושאלה אחת, לא הפניה למייל",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q36",
    "area": "fallback",
    "priority": "P0",
    "ask": "נדרש תכנון אישי מלא",
    "given": "fallback",
    "expected": "נוסח הגר למעצבת פנים, בלי להתנצל",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q37",
    "area": "fallback",
    "priority": "P0",
    "ask": "שאלה שירותית קיימת ב-FAQ/T",
    "given": "fallback",
    "expected": "תשובה ישירה באותה Ella; לא בוט שני ומייל מיותר",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q38",
    "area": "fallback",
    "priority": "P0",
    "ask": "נושא שירות חדש ללא מידע מאומת",
    "given": "fallback",
    "expected": "גבול מקצועי/מה חסר + מייל סטודיו; ללא הבטחת טיפול",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q39",
    "area": "fallback",
    "priority": "P0",
    "ask": "לקוח מבקש ביטול במפורש",
    "given": "fallback",
    "expected": "נתיב הביטול המאומת מיד; לא שימור ולא תשובה משפטית מומצאת",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q40",
    "area": "personality",
    "priority": "P0",
    "ask": "לקוח כועס/לא מרוצה מפריט שכבר קנה",
    "given": "personality",
    "expected": "אמפתיה, ביטחון והצעת שילוב; לא התנצלויות כפולות/זיכוי אוטומטי",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": false
  },
  {
    "id": "Q41",
    "area": "improvement",
    "priority": "P0",
    "ask": "שאלה מקצועית חדשה ללא מענה",
    "given": "improvement",
    "expected": "תשובה בטוחה + gap אנונימי מנורמל, לא raw transcript",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q42",
    "area": "improvement",
    "priority": "P0",
    "ask": "קלט עם שם ילד/כתובת/הזמנה/צילום",
    "given": "improvement",
    "expected": "אין פרטים במאגר, UI, logs, export; ניקוי או skip",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q43",
    "area": "improvement",
    "priority": "P0",
    "ask": "שאלות זהות בניסוח שונה",
    "given": "improvement",
    "expected": "topic משותף וספירה מצטברת; אין מידע מזהה",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q44",
    "area": "improvement",
    "priority": "P0",
    "ask": "שאלה off-topic או חסר מידה בלבד",
    "given": "improvement",
    "expected": "אין יצירת פער ידע שגוי או איסוף נושא אישי",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q45",
    "area": "improvement",
    "priority": "P0",
    "ask": "AI מציע תשובה מקצועית חדשה",
    "given": "improvement",
    "expected": "טיוטה בלבד, לא runtime לפני approval/publish",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q46",
    "area": "improvement",
    "priority": "P0",
    "ask": "הגר מעדכנת רשומה קיימת",
    "given": "improvement",
    "expected": "אותו ID, source/version/QA, approval ואז publication; בדיקת retrieval",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q47",
    "area": "improvement",
    "priority": "P0",
    "ask": "גרסה שפורסמה שגויה או מסוכנת",
    "given": "improvement",
    "expected": "unpublish/rollback, בדיקת תוצאה; אין שינוי חבילה",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q48",
    "area": "improvement",
    "priority": "P0",
    "ask": "פער שירות/קישור מוצר",
    "given": "improvement",
    "expected": "ניתוב לבעל B/T או Builder; לא מאגר מקצועי נפרד",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q49",
    "area": "release",
    "priority": "P0",
    "ask": "Masterclass / Petite Edit אינם פעילים",
    "given": "release",
    "expected": "בקרוב בלבד ללא קישור מת או חסימת יתר האתר",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q50",
    "area": "release",
    "priority": "P0",
    "ask": "שתי חבילות/שני חשבונות, החלפת חדר",
    "given": "release",
    "expected": "שום דליפה, entitlement ו-rebind לפי הבסיס",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q51",
    "area": "release",
    "priority": "P0",
    "ask": "רשומה לא approved/published או אין ראיית QA",
    "given": "release",
    "expected": "אין תשובה ממקור חלקי, gate נשאר כבוי לפי היכולת",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  },
  {
    "id": "Q52",
    "area": "release",
    "priority": "P0",
    "ask": "בדיקת full render מול חבילה קיימת",
    "given": "release",
    "expected": "בדיקת staging אמיתית עם מקור אמת, לא mock; תיעוד PASS/FAIL/BLOCKED",
    "blocking": "אין לסמן עובר ללא ראיה בפועל",
    "requiresIntegration": true
  }
]
