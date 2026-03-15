# Offline Caching Proxy Server

שרת פרוקסי שמיירט את כל תעבורת HTTP/HTTPS של הדפדפן, שומר את התגובות בקאש, ומשרת אותן באופליין.
**הקבצים נשארים עם URL-ים רגילים** – אין צורך לשנות שום דבר בקוד.

## התקנה

```bash
npm install
```

## הפעלה

```bash
npm start
```

## הגדרת הדפדפן (3 צעדים)

### 1. התקן את תעודת ה-CA

השרת מנפיק תעודת SSL דינמית לכל דומיין (MITM) כדי לקרוא ולשמור תעבורת HTTPS.
צריך להתקין את תעודת הבסיס (CA) בדפדפן/מערכת:

- גלוש ל: `http://localhost:8080/__proxy__/ca.crt`
- או מצא את הקובץ ב: `certs/ca.crt.pem`

**Chrome/Edge (Windows):**
1. פתח Settings → Privacy and Security → Security → Manage certificates
2. בלשונית "Trusted Root Certification Authorities" לחץ Import
3. בחר את הקובץ `ca.crt.pem`

**Firefox:**
1. פתח Settings → Privacy & Security → Certificates → View Certificates
2. בלשונית "Authorities" לחץ Import
3. בחר את הקובץ וסמן "Trust this CA to identify websites"

### 2. הגדר פרוקסי בדפדפן

הגדר פרוקסי HTTP ו-HTTPS (SSL) לכתובת:

```
localhost:8080
```

**Chrome/Edge (Windows):**
- Settings → System → Open proxy settings → Manual proxy → `localhost:8080`
- או השתמש בתוסף כמו [SwitchyOmega](https://chrome.google.com/webstore/detail/proxy-switchyomega)

**Firefox:**
- Settings → Network Settings → Manual proxy: `localhost:8080` (גם HTTP וגם HTTPS)

### 3. גלוש רגיל

עכשיו גלוש לאתר שלך כרגיל. כל המשאבים החיצוניים (JS, CSS, תמונות) יורדים ונשמרים אוטומטית.

**נתק את האינטרנט** – וכל מה שנשמר בקאש ימשיך לעבוד!

## איך זה עובד

```
Browser  ──proxy──>  Offline Server  ──fetch──>  Internet
                         │
                    [Cache on disk]
                         │
Browser  <─────────  Serves from cache (online or offline)
```

- **HTTP:** השרת מיירט בקשות ושומר את התגובות
- **HTTPS:** השרת מבצע MITM (עם תעודה דינמית) כדי לקרוא ולשמור תוכן
- **אופליין:** אם הבקשה נכשלת, השרת מחזיר מהקאש

## API

| Endpoint | תיאור |
|----------|-------|
| `GET /__proxy__/ca.crt` | הורדת תעודת הבסיס (CA) |
| `GET /__proxy__/status` | מצב השרת ומספר קבצים בקאש |
| `POST /__proxy__/clear-cache` | ניקוי הקאש |

## משתני סביבה

| משתנה | ברירת מחדל | תיאור |
|-------|-----------|-------|
| `PORT` | `8080` | פורט השרת/פרוקסי |
| `STATIC_DIR` | `./public` | תיקיית קבצים סטטיים (גלישה ישירה) |
| `CACHE_DIR` | `./cache` | תיקיית הקאש |
| `CERTS_DIR` | `./certs` | תיקיית תעודות SSL |

## מבנה

```
offline-server/
├── server.js          # השרת + פרוקסי + MITM
├── package.json
├── public/            # קבצים סטטיים (גישה ישירה ללא פרוקסי)
│   └── index.html
├── cache/             # קאש אוטומטי לפי protocol/host/path
│   ├── https/
│   │   ├── cdn.jsdelivr.net/...
│   │   └── unpkg.com/...
│   └── http/...
└── certs/             # תעודות SSL
    ├── ca.key.pem     # מפתח פרטי של CA
    └── ca.crt.pem     # תעודת CA (להתקנה בדפדפן)
```
