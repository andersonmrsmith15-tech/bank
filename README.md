# Namuna Bank

Bank tizimi va onlayn LLM maslahatchi.

## Ishga tushirish

Node.js 22.13 yoki undan yangi versiya kerak.

```bash
npm install
cp .env.example .env   # GEMINI_API_KEY qiymatini yozing
npm start              # http://localhost:3000
npm test
```

## Netlify'ga joylash

1. Kodni GitHub'ga yuboring.
2. [app.netlify.com](https://app.netlify.com) saytida **Add new project → Import an existing project** orqali repozitoriyni tanlang. Build sozlamalari `netlify.toml` faylidan olinadi.
3. Deploydan oldin **Environment variables** bo'limiga `GEMINI_API_KEY` ni qo'shing. `.env` fayli Netlify'ga bormaydi.
4. Deploy qiling. Postgres bazani (Netlify Database) va jadvallarni Netlify o'zi yaratadi.

Papkani sichqoncha bilan tashlab joylash (drag and drop) to'g'ri kelmaydi: unda API va baza ishlamaydi.

## Tuzilishi

- `server/advisor.js`: maslahatchi ko'rsatmalari va Gemini API so'rovi
- `server/app.js`: API yo'llari va cheklovlar
- `server/db.js`: hisoblar, o'tkazmalar, suhbatlar (Postgres)
- `netlify/functions/api.js`: API'ning Netlify'dagi kirish nuqtasi
- `netlify/database/migrations/`: baza jadvallari. O'zgartirish uchun yangi fayl qo'shing, eskisini tahrirlamang
- `server/index.js`, `server/local-db.js`: faqat kompyuterda ishga tushirish uchun, baza `data/pg` papkasida
- `public/products.json`: kredit va omonat shartlari. Maslahatchi ham, kalkulyator ham shu fayldan oladi; o'zgartirgach qayta deploy qiling
- `public/`: sayt

## Bilib qo'ying

- Bank nomi, mahsulotlar va stavkalar namuna. Yangi hisobga 1 000 000 so'm sinov mablag'i beriladi.
- Maslahatchi mijozning hisobi va balansini ko'rmaydi. Savollar Google Gemini API'ga yuboriladi. Bepul tarifda Google ulardan mahsulotlarini yaxshilashda foydalanadi, shuning uchun haqiqiy mijozlar uchun pullik tarifga o'ting.
