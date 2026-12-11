# Abdera mobil (iOS + Android)

Veli, öğretmen ve yönetici girişli Expo (React Native) uygulaması. Kapsam ve kurallar:
`docs/10-decisions.md` AT. Backend'e ayrı uç açılmaz; web'in uçları ve cookie oturumu kullanılır.

## Yerelde çalıştırma

```bash
npm install
```

API adresini `mobile/.env.local`'a yaz (git'e girmez). Yazılmazsa `localhost:8080` kullanılır,
o port başka bir projenin olabilir:

```bash
echo "EXPO_PUBLIC_API_BASE_URL=http://localhost:8091" > .env.local
```

```bash
npx expo run:ios
```

## Okula özel derleme (white-label)

Telefondaki uygulama adı ve simgesi çalışma anında değişmez; derlemede `app.config.ts`'in ortam
değişkenleriyle verilir: `APP_NAME`, `APP_SLUG`, `APP_ID`, `APP_ICON`, `APP_SCHEME`,
`APP_BACKGROUND`, `APP_SCHOOL_NAME`, `APP_SCHOOL_SHORT_NAME`. Uygulama içindeki ad ve logo ise
okulun sunucusundan (`/api/instance/config`) gelir ve yöneticinin Hesap → "Okul adı ve logosu"
ekranından değişir (AT9).

## Kontroller

```bash
npx tsc --noEmit
```

```bash
npx expo lint
```
