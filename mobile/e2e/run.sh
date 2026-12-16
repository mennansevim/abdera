#!/usr/bin/env bash
# Mobil e2e: taze bir Postgres + API + demo seed kurar, öğretmenin bir dersini "şimdi"ye taşır
# (yoklama penceresi açık olsun diye), Metro'yu bu API'ye bağlar ve Maestro akışlarını koşar.
# Kendi başlattığı her şeyi (konteyner, API, Metro) çıkarken kapatır.
#
#   e2e/run.sh ios              # açık iOS simülatöründe yüklü debug build'e karşı
#   e2e/run.sh android          # açık Android emülatöründe yüklü debug build'e karşı
#   e2e/run.sh ios --build      # önce debug build'i derleyip kurar
#
# Gerekenler: docker, dotnet 10, node, maestro (https://maestro.dev), açık bir simülatör/emülatör.
set -euo pipefail

PLATFORM="${1:-}"
BUILD="${2:-}"
if [[ "$PLATFORM" != "ios" && "$PLATFORM" != "android" ]]; then
  echo "kullanım: e2e/run.sh ios|android [--build]" >&2
  exit 2
fi

MOBILE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_DIR="$(cd "$MOBILE_DIR/.." && pwd)"
OUT_DIR="$MOBILE_DIR/e2e/.out"
mkdir -p "$OUT_DIR"

DB_CONTAINER="abdera-mobile-e2e-db"
DB_PORT="${E2E_DB_PORT:-5443}"
API_PORT="${E2E_API_PORT:-8095}"
METRO_PORT=8081
API="http://127.0.0.1:$API_PORT"

# Yalnızca bu yerel test kurulumunun hesapları; seed (DevelopmentMockData) bunları üretir.
ADMIN_EMAIL="admin@example.com"
ADMIN_PASSWORD="E2eAdmin123!"
ADMIN_NEW_PASSWORD="E2eAdminYeni456!"
TEACHER_EMAIL="mock.derya.celik@abdera.local"
TEACHER_PASSWORD="DemoTeacher123!"
GUARDIAN_PHONE="05550000001"
SIBLING_GUARDIAN_PHONE="05551000001"  # Elif Arslan: iki çocuklu veli (Emir, Deniz)
LESSON_STUDENT="İpek Öztürk"  # Derya Çelik'in öğrencisi
# Maestro büyük/küçük harf duyarsız eşleşmede Türkçe İ/Ö'yü tutturamıyor; akışlar bu deseni kullanır.
LESSON_STUDENT_MATCH=".*pek .zt.rk.*"

API_PID=""
METRO_PID=""
cleanup() {
  [[ -n "$METRO_PID" ]] && kill "$METRO_PID" 2>/dev/null || true
  [[ -n "$API_PID" ]] && kill "$API_PID" 2>/dev/null || true
  docker rm -f "$DB_CONTAINER" >/dev/null 2>&1 || true
}
trap cleanup EXIT

port_busy() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }
for port in "$DB_PORT" "$API_PORT" "$METRO_PORT"; do
  if port_busy "$port"; then
    echo "Port $port kullanımda; e2e kendi Postgres/API/Metro'sunu açar. Önce onu kapat." >&2
    exit 1
  fi
done

echo "› Postgres ($DB_PORT)"
docker rm -f "$DB_CONTAINER" >/dev/null 2>&1 || true
docker run -d --name "$DB_CONTAINER" -e POSTGRES_USER=abdera -e POSTGRES_PASSWORD=abdera -e POSTGRES_DB=abdera \
  -p "127.0.0.1:$DB_PORT:5432" postgres:16-alpine >/dev/null
until docker exec "$DB_CONTAINER" pg_isready -U abdera >/dev/null 2>&1; do sleep 1; done

echo "› API ($API_PORT)"
(
  cd "$REPO_DIR/backend/src/Abdera.Api"
  ASPNETCORE_ENVIRONMENT=Development \
  ASPNETCORE_URLS="$API" \
  ConnectionStrings__Default="Host=127.0.0.1;Port=$DB_PORT;Database=abdera;Username=abdera;Password=abdera" \
  Bootstrap__AdminEmail="$ADMIN_EMAIL" \
  Bootstrap__AdminPassword="$ADMIN_PASSWORD" \
  Auth__KeysDirectory="$OUT_DIR/keys" \
  AudioClips__Directory="$OUT_DIR/audio" \
  exec dotnet run --no-launch-profile
) >"$OUT_DIR/api.log" 2>&1 &
API_PID=$!
for _ in $(seq 1 180); do
  curl -sf -o /dev/null "$API/health" && break
  kill -0 "$API_PID" 2>/dev/null || { echo "API başlamadı, bkz. $OUT_DIR/api.log" >&2; exit 1; }
  sleep 1
done
curl -sf -o /dev/null "$API/health" || { echo "API /health yanıt vermedi" >&2; exit 1; }

echo "› Demo verisi ve test dersi"
JAR="$OUT_DIR/admin.jar"
rm -f "$JAR"
curl -sf -c "$JAR" -o /dev/null -H 'Content-Type: application/json' \
  -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\",\"expectedRole\":\"Admin\"}" "$API/api/auth/login"
curl -sf -b "$JAR" -c "$JAR" -o /dev/null -X POST "$API/api/dev/mock-data/seed"

# Velinin hazır şifresi yok (docs/10-decisions.md AX): okul verir, akışlar o şifreyle girer.
issue_guardian_password() {
  local id
  id="$(curl -sf -b "$JAR" "$API/api/guardians/by-phone?phone=$1" | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["id"])')"
  curl -sf -b "$JAR" -X POST "$API/api/guardians/$id/reset-password" | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["password"])'
}
GUARDIAN_PASSWORD="$(issue_guardian_password "$GUARDIAN_PHONE")"
SIBLING_GUARDIAN_PASSWORD="$(issue_guardian_password "$SIBLING_GUARDIAN_PHONE")"

# Öğretmenin en az bir gün sonraki ilk planlı dersini 5 dakika önce başlamış gibi taşı: yoklama
# penceresi açık olur, ders Bugün listesine düşer ve öğretmene ders değişikliği bildirimi gider.
FROM="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
TO="$(date -u -v+30d +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d '+30 days' +%Y-%m-%dT%H:%M:%SZ)"
curl -sf -b "$JAR" "$API/api/calendar?from=$FROM&to=$TO" >"$OUT_DIR/calendar.json"
PATCH_BODY="$(LESSON_STUDENT="$LESSON_STUDENT" python3 -I - "$OUT_DIR/calendar.json" <<'PY'
import datetime as dt, json, os, sys
lessons = json.load(open(sys.argv[1]))
now = dt.datetime.now(dt.timezone.utc)
def start(l): return dt.datetime.fromisoformat(l["startAt"].replace("Z", "+00:00"))
candidates = sorted(
    (l for l in lessons if l["studentName"] == os.environ["LESSON_STUDENT"] and l["status"] == "Normal"
     and start(l) > now + dt.timedelta(days=1)),
    key=start)
if not candidates:
    sys.exit("taşınacak ders bulunamadı")
l = candidates[0]
begin = (now - dt.timedelta(minutes=5)).replace(second=0, microsecond=0)
print(json.dumps({"id": l["id"], "body": {
    "studentId": l["studentId"], "teacherId": l["teacherId"],
    "startAt": begin.isoformat().replace("+00:00", "Z"), "durationMinutes": 50, "status": "Normal"}}))
PY
)"
LESSON_ID="$(python3 -I -c 'import json,sys; print(json.loads(sys.argv[1])["id"])' "$PATCH_BODY")"
BODY="$(python3 -I -c 'import json,sys; print(json.dumps(json.loads(sys.argv[1])["body"]))' "$PATCH_BODY")"
curl -sf -b "$JAR" -o /dev/null -X PATCH -H 'Content-Type: application/json' -d "$BODY" "$API/api/lessons/$LESSON_ID"

if [[ "$PLATFORM" == "android" ]]; then
  ADB="${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb"
  # Emülatör localhost'u Mac'e yönlendirsin: aynı API adresi iki platformda da çalışır.
  "$ADB" reverse "tcp:$API_PORT" "tcp:$API_PORT" >/dev/null
  "$ADB" reverse "tcp:$METRO_PORT" "tcp:$METRO_PORT" >/dev/null
fi

if [[ "$BUILD" == "--build" ]]; then
  echo "› $PLATFORM debug build"
  (cd "$MOBILE_DIR" && EXPO_PUBLIC_API_BASE_URL="http://localhost:$API_PORT" npx expo run:"$PLATFORM" --no-bundler) \
    >"$OUT_DIR/build-$PLATFORM.log" 2>&1 || { echo "build düştü, bkz. $OUT_DIR/build-$PLATFORM.log" >&2; exit 1; }
fi

echo "› Metro ($METRO_PORT) -> $API"
# process.env, .env.local'daki EXPO_PUBLIC_API_BASE_URL'in önüne geçer; --clear eski adresi
# taşıyan önbelleği atar (EXPO_PUBLIC_* paketlenirken koda gömülür).
(cd "$MOBILE_DIR" && EXPO_PUBLIC_API_BASE_URL="http://localhost:$API_PORT" CI=1 \
  exec npx expo start --port "$METRO_PORT" --clear) >"$OUT_DIR/metro.log" 2>&1 &
METRO_PID=$!
until curl -sf -o /dev/null "http://127.0.0.1:$METRO_PORT/status"; do
  kill -0 "$METRO_PID" 2>/dev/null || { echo "Metro başlamadı, bkz. $OUT_DIR/metro.log" >&2; exit 1; }
  sleep 1
done
# İlk paketi önceden derlet; aksi halde ilk akış uygulama açılırken zaman aşımına düşebilir.
curl -sf -o /dev/null "http://127.0.0.1:$METRO_PORT/index.bundle?platform=$PLATFORM&dev=true&minify=false" || true

echo "› Maestro"
# Sıra önemli: ilk girişte şifre değiştiren akış (yönetici) önce koşar, sonrakiler yeni
# şifreyle girer. Maestro'nun executionOrder ayarı bu sürümde akışları hiç bulamadığı için sıra burada.
FLOWS=(
  auth-errors
  admin-first-login
  admin-today
  admin-billing-collect
  admin-students
  admin-account
  teacher-attendance
  teacher-week-notifications
  guardian-first-login
  guardian-rsvp
  guardian-tabs
  guardian-siblings
  logout
)
# Yalnızca bazı akışları koşmak için: E2E_FLOWS="guardian-first-login logout" e2e/run.sh ios
# (sonraki akışlar öncekilerin değiştirdiği şifrelere bağlı; gerekiyorsa o akışları da listeye ekle).
if [[ -n "${E2E_FLOWS:-}" ]]; then read -r -a FLOWS <<<"$E2E_FLOWS"; fi
DEVICE_ARGS=()
[[ -n "${E2E_DEVICE:-}" ]] && DEVICE_ARGS=(--device "$E2E_DEVICE")
run_flow() {
  maestro ${DEVICE_ARGS[@]+"${DEVICE_ARGS[@]}"} test "$MOBILE_DIR/e2e/flows/$1.yaml" \
    --format junit --output "$OUT_DIR/report-$PLATFORM-$1.xml" \
    --test-output-dir "$OUT_DIR/artifacts-$PLATFORM" \
    -e ADMIN_EMAIL="$ADMIN_EMAIL" \
    -e ADMIN_PASSWORD="$ADMIN_PASSWORD" \
    -e ADMIN_NEW_PASSWORD="$ADMIN_NEW_PASSWORD" \
    -e TEACHER_EMAIL="$TEACHER_EMAIL" \
    -e TEACHER_PASSWORD="$TEACHER_PASSWORD" \
    -e GUARDIAN_PHONE="$GUARDIAN_PHONE" \
    -e GUARDIAN_PASSWORD="$GUARDIAN_PASSWORD" \
    -e SIBLING_GUARDIAN_PHONE="$SIBLING_GUARDIAN_PHONE" \
    -e SIBLING_GUARDIAN_PASSWORD="$SIBLING_GUARDIAN_PASSWORD" \
    -e LESSON_STUDENT_MATCH="$LESSON_STUDENT_MATCH" >"$OUT_DIR/maestro-$PLATFORM-$1.log" 2>&1
}
# Maestro'nun cihaz sürücüsü ara sıra kopar (akış hiç başlamadan "Device became unreachable"):
# bu ortam hatasıdır, akış bir kez yeniden denenir. Uygulamadan gelen bir hata yeniden denenmez.
driver_dropped() { grep -rqs "DeviceUnreachable\|unreachable" "$HOME/.maestro/tests/$(ls -t "$HOME/.maestro/tests" | head -1)/maestro.log"; }
FAILED=0
for flow in "${FLOWS[@]}"; do
  echo "  · $flow"
  if ! run_flow "$flow"; then
    if driver_dropped && { echo "    ↻ $flow (cihaz sürücüsü koptu, yeniden)"; run_flow "$flow"; }; then
      :
    else
      echo "    ✗ $flow (bkz. $OUT_DIR/maestro-$PLATFORM-$flow.log)"
      FAILED=1
      break # sonraki akışlar bu akışın bıraktığı duruma (değişen şifreler) bağlı
    fi
  fi
  echo "    ✓ $flow"
done
# E2E_HOLD=1: akışlardan sonra API/Metro/veritabanı ayakta kalır (ekranı elle incelemek için);
# $OUT_DIR/release dosyası oluşunca kapanır.
if [[ -n "${E2E_HOLD:-}" ]]; then
  rm -f "$OUT_DIR/release"
  echo "› bekliyor (kapatmak için: touch $OUT_DIR/release)"
  until [[ -f "$OUT_DIR/release" ]]; do sleep 2; done
fi
exit "$FAILED"
