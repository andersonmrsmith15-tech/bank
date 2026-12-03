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

## Tuzilishi

- `server/advisor.js`: maslahatchi ko'rsatmalari va Gemini API so'rovi
- `server/app.js`: API yo'llari va cheklovlar
- `server/db.js`: hisoblar, o'tkazmalar, suhbatlar (SQLite, `data/bank.db`)
- `public/products.json`: kredit va omonat shartlari. Maslahatchi ham, kalkulyator ham shu fayldan oladi; o'zgartirgach serverni qayta ishga tushiring
- `public/`: sayt

## Bilib qo'ying

- Bank nomi, mahsulotlar va stavkalar namuna. Yangi hisobga 1 000 000 so'm sinov mablag'i beriladi.
- Maslahatchi mijozning hisobi va balansini ko'rmaydi. Savollar Google Gemini API'ga yuboriladi. Bepul tarifda Google ulardan mahsulotlarini yaxshilashda foydalanadi, shuning uchun haqiqiy mijozlar uchun pullik tarifga o'ting.
- Internetga joylashda `NODE_ENV=production`, `HOST=0.0.0.0`, HTTPS va proksi ortida bo'lsa `TRUST_PROXY=1` kerak.
