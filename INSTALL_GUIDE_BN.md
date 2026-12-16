# TANJIL CYBER IDENTITY V2.6 — বাংলা সেটআপ গাইড

## ১) নতুন GitHub repository তৈরি

1. GitHub-এ New repository তৈরি করো।
2. এই ZIP extract করো।
3. `TANJIL-CYBER-IDENTITY-V2.6` folder-এর ভেতরের সব ফাইল ও folder repository root-এ upload করো। বাইরের folder-টি nested হিসেবে upload কোরো না।
4. `.env` বা কোনো real password, database URL, SMTP credential GitHub-এ upload কোরো না।

## ২) Render PostgreSQL

1. Render Dashboard → New → PostgreSQL।
2. Web Service-এর একই region নির্বাচন করো।
3. Database তৈরি হলে Connect section থেকে **Internal Database URL** copy করো।
4. সেটি Web Service-এর `DATABASE_URL` environment variable-এ বসাও।

আগের database-এ user/data থাকলে সেটি না মুছে সেই database URL-ই ব্যবহার করো। নতুন database নিলে নতুন database হবে—পুরোনো account সেখানে থাকবে না।

## ৩) Render Web Service

- New → Web Service → নতুন GitHub repository connect করো।
- Build Command: `npm install`
- Start Command: `npm start`
- Node version: 20 বা তার বেশি, 27-এর নিচে।

## ৪) প্রয়োজনীয় Environment Variables

```env
NODE_ENV=production
DATABASE_URL=<Render Internal Database URL>
SESSION_SECRET=<কমপক্ষে ৩২ অক্ষরের random secret>
APP_URL=https://<তোমার-render-service>.onrender.com
ADMIN_USERNAME=<তোমার owner username>
ADMIN_PASSWORD=<প্রথম bootstrap-এর জন্য ১২-৭২ অক্ষরের unique password>
ADMIN_EMAIL=<তোমার সঠিক email>
```

`SESSION_SECRET` PowerShell-এ তৈরি করতে পারো:

```powershell
$bytes = New-Object byte[] 48
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$secret = [BitConverter]::ToString($bytes).Replace("-", "").ToLower()
$rng.Dispose()
Write-Host $secret
```

প্রথম সফল Owner bootstrap-এর পরে Render থেকে `ADMIN_PASSWORD` সরিয়ে দাও। এরপর Owner username বদলাবে না, কারণ bootstrap lock চালু হয়ে যাবে। Owner password website-এর Account Security থেকে পরিবর্তন করতে পারবে।

## ৫) Email Verification ও Password Reset-এর জন্য SMTP

Gmail ব্যবহার করলে Google Account-এ 2-Step Verification চালু করে App Password তৈরি করো। সাধারণ Gmail password নয়, App Password ব্যবহার করবে।

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<তোমার পুরো Gmail address>
SMTP_PASS=<Google App Password>
MAIL_FROM=TANJIL CYBER IDENTITY <তোমার Gmail address>
```

SMTP configure না থাকলে production-এ নতুন registration verification link পাঠানো হবে না।

## ৬) Deploy-এর পরে পরীক্ষা

1. `https://<তোমার-service>.onrender.com/api/health` খোলো।
2. `status: online`, `schema: ready`, `missingTables: []` দেখতে হবে।
3. Owner account দিয়ে Sign In করো।
4. Account Security → authenticator setup করো; QR scan করে 6-digit code দাও। Recovery codes নিরাপদ জায়গায় রাখো।
5. দ্বিতীয় একটি user account তৈরি করতে SMTP verification লাগবে।
6. Messenger, group, profile privacy, Skill Test, Challenges এবং Owner Control Center পরীক্ষা করো।

## ৭) Local test

Node.js 20+ এবং PostgreSQL install/configure করার পরে:

```powershell
npm install
npm run check
npm run test:security
npm start
```

`npm run check` source syntax ও local asset/page references যাচাই করে। `npm run test:security` TOTP standard test vectors যাচাই করে। এগুলো live Render, SMTP বা browser end-to-end test-এর বিকল্প নয়।
