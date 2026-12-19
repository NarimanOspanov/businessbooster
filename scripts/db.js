// Подключение к Azure SQL и таблица звонков.
//
// Строка подключения берётся из переменной SQL_CONNECTION_STRING, а если её
// нет — из файла ~/.azure-sql-connection. В репозиторий она не попадает.
//
//   node scripts/db.js migrate  — создать таблицу, если её нет
//   node scripts/db.js check    — проверить связь и показать, что в таблице
//   node scripts/db.js last     — последние 10 звонков

const fs = require("fs");
const os = require("os");
const path = require("path");
const sql = require("mssql");

const CONN_FILE =
  process.env.SQL_CONNECTION_FILE ||
  path.join(os.homedir(), ".azure-sql-connection");

function connectionString() {
  if (process.env.SQL_CONNECTION_STRING) return process.env.SQL_CONNECTION_STRING.trim();
  try {
    return fs.readFileSync(CONN_FILE, "utf8").trim();
  } catch {
    return null;
  }
}

let poolPromise = null;

// Один пул на процесс. Каждый звонок открывает соединение заново — это
// секунды задержки на вебхуке и быстро упирается в лимит подключений.
function getPool() {
  const conn = connectionString();
  if (!conn) return Promise.reject(new Error("нет строки подключения"));
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(conn)
      .connect()
      .catch((e) => {
        poolPromise = null; // иначе первая же ошибка залипнет навсегда
        throw e;
      });
  }
  return poolPromise;
}

// Подключение для миграций схемы: индекс на двухстах тысячах строк на 10 DTU
// строится минуты, а обычный таймаут запроса — 15 секунд. Обрыв по таймауту
// откатывал CREATE INDEX, следующий вызов начинал заново — и так по кругу,
// с процессором и журналом у 100%.
let ddlPromise = null;
function ddlPool() {
  const conn = connectionString();
  if (!conn) return Promise.reject(new Error("нет строки подключения"));
  if (!ddlPromise) {
    let cfg;
    try { cfg = sql.ConnectionPool.parseConnectionString(conn); } catch { cfg = null; }
    if (!cfg) return getPool(); // строку не разобрали — обычный пул
    cfg.requestTimeout = 60 * 60 * 1000;
    cfg.pool = Object.assign({}, cfg.pool || {}, { max: 1, min: 0 });
    ddlPromise = new sql.ConnectionPool(cfg).connect().catch((e) => { ddlPromise = null; throw e; });
  }
  return ddlPromise;
}

const SCHEMA = `
-- Клиника = организация в Clerk. Звонок принадлежит клинике по номеру, на
-- который позвонили: у каждой он свой, и это единственный признак, известный
-- ещё до того, как кто-то что-то сказал.
IF OBJECT_ID('dbo.clinics', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.clinics (
    id               INT IDENTITY(1,1) PRIMARY KEY,
    org_id           NVARCHAR(64)  NOT NULL,
    name             NVARCHAR(200) NOT NULL,
    created_at       DATETIME2(0)  NOT NULL CONSTRAINT DF_clinics_created DEFAULT SYSUTCDATETIME(),
    phone_number_id  NVARCHAR(64)  NULL,
    agent_id         NVARCHAR(64)  NULL,
    public_number    NVARCHAR(32)  NULL,
    telegram_chat_id NVARCHAR(64)  NULL,
    is_active        BIT           NOT NULL CONSTRAINT DF_clinics_active DEFAULT 1
  );
  CREATE UNIQUE INDEX UX_clinics_org ON dbo.clinics (org_id);
  -- Номер закреплён за одной клиникой: два владельца у одного номера
  -- означают чужие записи в чужом кабинете.
  CREATE UNIQUE INDEX UX_clinics_phone ON dbo.clinics (phone_number_id)
    WHERE phone_number_id IS NOT NULL;
END

IF OBJECT_ID('dbo.calls', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.calls (
    id               INT IDENTITY(1,1) PRIMARY KEY,
    conversation_id  NVARCHAR(64)  NOT NULL,
    received_at      DATETIME2(0)  NOT NULL CONSTRAINT DF_calls_received DEFAULT SYSUTCDATETIME(),
    agent_id         NVARCHAR(64)  NULL,
    caller_number    NVARCHAR(32)  NULL,
    duration_secs    INT           NOT NULL CONSTRAINT DF_calls_dur DEFAULT 0,
    client_name      NVARCHAR(120) NULL,
    client_phone     NVARCHAR(32)  NULL,
    service          NVARCHAR(200) NULL,
    desired_time     NVARCHAR(120) NULL,
    is_booked        BIT           NOT NULL CONSTRAINT DF_calls_booked DEFAULT 0,
    is_urgent        BIT           NOT NULL CONSTRAINT DF_calls_urgent DEFAULT 0,
    summary          NVARCHAR(MAX) NULL,
    transcript       NVARCHAR(MAX) NULL,
    raw              NVARCHAR(MAX) NULL
  );
  -- Один разговор — одна строка. ElevenLabs повторяет вебхук при сбое,
  -- без этого повтор создал бы дубль записи у клиники.
  CREATE UNIQUE INDEX UX_calls_conversation ON dbo.calls (conversation_id);
  CREATE INDEX IX_calls_received ON dbo.calls (received_at DESC);
  CREATE INDEX IX_calls_urgent ON dbo.calls (is_urgent) WHERE is_urgent = 1;
END

-- Добавляем по одной: таблица уже с данными, пересоздавать её нельзя.
IF COL_LENGTH('dbo.calls', 'clinic_id') IS NULL
  ALTER TABLE dbo.calls ADD clinic_id INT NULL;
IF COL_LENGTH('dbo.calls', 'phone_number_id') IS NULL
  ALTER TABLE dbo.calls ADD phone_number_id NVARCHAR(64) NULL;
IF COL_LENGTH('dbo.calls', 'agent_number') IS NULL
  ALTER TABLE dbo.calls ADD agent_number NVARCHAR(32) NULL;
IF COL_LENGTH('dbo.calls', 'direction') IS NULL
  ALTER TABLE dbo.calls ADD direction NVARCHAR(16) NULL;

-- Анкета клиники: из неё собирается промпт агента. Держим целиком в JSON —
-- набор полей ещё будет меняться после первых клиник, и каждое изменение не
-- должно быть миграцией таблицы.
IF COL_LENGTH('dbo.clinics', 'profile_json') IS NULL
  ALTER TABLE dbo.clinics ADD profile_json NVARCHAR(MAX) NULL;
-- Когда анкету последний раз переносили в агента. Если пусто или старее
-- правки анкеты — клиника видит, что изменения ещё не в работе.
IF COL_LENGTH('dbo.clinics', 'profile_saved_at') IS NULL
  ALTER TABLE dbo.clinics ADD profile_saved_at DATETIME2(0) NULL;
IF COL_LENGTH('dbo.clinics', 'agent_built_at') IS NULL
  ALTER TABLE dbo.clinics ADD agent_built_at DATETIME2(0) NULL;

-- Какие звонки можно показывать на витрине со звуком. По умолчанию НИ ОДИН:
-- демо-номер публичный, на него звонят посторонние, и их голос обезличить
-- нельзя — в отличие от номера и имени. Отметку ставим руками, для своих
-- проверочных звонков.
IF COL_LENGTH('dbo.calls', 'demo_public') IS NULL
  ALTER TABLE dbo.calls ADD demo_public BIT NOT NULL CONSTRAINT DF_calls_demo_public DEFAULT 0;

-- Ключ, по которому ассистент клиники обращается к нашему посреднику за её
-- расписанием. Лежит в конфигурации агента, а не на странице: по нему мы
-- узнаём клинику, не принимая её идентификатор из запроса.
IF COL_LENGTH('dbo.clinics', 'tool_key') IS NULL
  ALTER TABLE dbo.clinics ADD tool_key NVARCHAR(64) NULL;

-- Пул номеров. Номер у Zadarma активируется до двух рабочих дней, поэтому
-- купить его в момент онбординга нельзя: клиника нажала «выбрать», а номер
-- двое суток отвечает автоответчиком. Держим запас заранее и выдаём готовые.
IF OBJECT_ID('dbo.numbers', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.numbers (
    id              INT IDENTITY(1,1) PRIMARY KEY,
    number          NVARCHAR(32)  NOT NULL,
    provider        NVARCHAR(32)  NOT NULL CONSTRAINT DF_numbers_provider DEFAULT 'zadarma',
    -- preparing: куплен, но ещё не проведён через настройку или не активирован
    -- free: готов к выдаче | assigned: за клиникой | retired: отключён
    status          NVARCHAR(16)  NOT NULL CONSTRAINT DF_numbers_status DEFAULT 'preparing',
    phone_number_id NVARCHAR(64)  NULL,
    pbx_extension   NVARCHAR(32)  NULL,
    clinic_id       INT           NULL,
    note            NVARCHAR(200) NULL,
    created_at      DATETIME2(0)  NOT NULL CONSTRAINT DF_numbers_created DEFAULT SYSUTCDATETIME(),
    assigned_at     DATETIME2(0)  NULL
  );
  CREATE UNIQUE INDEX UX_numbers_number ON dbo.numbers (number);
  -- Тот же запрет, что и у клиник: один номер в ElevenLabs не может стоять за
  -- двумя строками, иначе звонок достанется не той клинике.
  CREATE UNIQUE INDEX UX_numbers_phone_id ON dbo.numbers (phone_number_id)
    WHERE phone_number_id IS NOT NULL;
  CREATE INDEX IX_numbers_status ON dbo.numbers (status);
END

-- Сессия шлюза WhatsApp у этой клиники. Отдельной колонкой, а не в анкете:
-- анкета чистится по списку известных полей, и сессия пропала бы при первом
-- же сохранении формы.
IF COL_LENGTH('dbo.clinics', 'wa_session') IS NULL
  ALTER TABLE dbo.clinics ADD wa_session NVARCHAR(64) NULL;

-- Сырые события от АТС Zadarma. Нужны, чтобы понять, приходит ли номер, с
-- которого сделана переадресация: по SIP до нас доезжает только звонящий.
-- Поля храним целиком в JSON — мы как раз ищем поле, названия которого не знаем.
IF OBJECT_ID('dbo.zadarma_events', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.zadarma_events (
    id          INT IDENTITY(1,1) PRIMARY KEY,
    received_at DATETIME2(0)  NOT NULL CONSTRAINT DF_zde_at DEFAULT SYSUTCDATETIME(),
    event       NVARCHAR(64)  NULL,
    fields      NVARCHAR(MAX) NULL
  );
  CREATE INDEX IX_zde_at ON dbo.zadarma_events (received_at DESC);
END
`;

// Выборки в кабинете всегда «звонки моей клиники за период», поэтому индекс
// --- Крыша --------------------------------------------------------------
//
// Ежедневный слепок квартир, которые хозяева выставили на продажу. Смысл в
// покрытии: спросят про квартиру, которой в базе нет, и ответить будет нечем.
//
// Три таблицы вместо одной, потому что у данных разный срок жизни. Параметры
// квартиры живут вечно и нужны для поиска. Телефон хозяина — персональные
// данные: его удаляют по требованию человека, отдельно от всего остального.
// Снимок карточки тяжёлый и нужен только тем квартирам, что мы показываем.
const SCHEMA_KRISHA = `
IF OBJECT_ID('dbo.krisha_flats', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.krisha_flats (
    id          BIGINT        NOT NULL PRIMARY KEY,   -- номер объявления на Крыше
    city        NVARCHAR(40)  NULL,
    rooms       INT           NULL,
    -- Площадь с сотыми: «52.13 м², 6 из 9, Жетысуский» на весь город одна.
    -- Это и есть ключ, по которому квартира узнаётся в объявлении агента.
    area        DECIMAL(7,2)  NULL,
    floor       INT           NULL,
    floors      INT           NULL,
    build_year  INT           NULL,
    house       NVARCHAR(60)  NULL,
    complex     NVARCHAR(160) NULL,
    cond        NVARCHAR(80)  NULL,
    district    NVARCHAR(100) NULL,
    price       BIGINT        NULL,
    addr        NVARCHAR(300) NULL,
    title       NVARCHAR(300) NULL,
    photos      INT           NULL,
    photo1      NVARCHAR(300) NULL,
    posted_on   DATE          NULL,                   -- дата публикации на Крыше
    first_seen  DATETIME2(0)  NOT NULL CONSTRAINT DF_kflats_first DEFAULT SYSUTCDATETIME(),
    last_seen   DATETIME2(0)  NOT NULL CONSTRAINT DF_kflats_last  DEFAULT SYSUTCDATETIME()
  );
  -- Поиск всегда начинается с площади, остальное сужает.
  CREATE INDEX IX_kflats_area ON dbo.krisha_flats (area, rooms, floor);
  CREATE INDEX IX_kflats_posted ON dbo.krisha_flats (posted_on DESC);
END

IF OBJECT_ID('dbo.krisha_phones', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.krisha_phones (
    flat_id  BIGINT       NOT NULL,
    phone    NVARCHAR(20) NOT NULL,                   -- только цифры, 7XXXXXXXXXX
    got_at   DATETIME2(0) NOT NULL CONSTRAINT DF_kphones_got DEFAULT SYSUTCDATETIME(),
    source   NVARCHAR(20) NULL,                       -- script | manual
    CONSTRAINT PK_krisha_phones PRIMARY KEY (flat_id, phone)
  );
END

IF OBJECT_ID('dbo.krisha_cards', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.krisha_cards (
    flat_id   BIGINT        NOT NULL PRIMARY KEY,
    card_json NVARCHAR(MAX) NOT NULL,                 -- фото, описание, характеристики
    taken_at  DATETIME2(0)  NOT NULL CONSTRAINT DF_kcards_taken DEFAULT SYSUTCDATETIME()
  );
END

-- Папка снимков на CDN Крыши: у объявления она одна и постоянная, а имена
-- файлов — просто номера. Зная папку, всю галерею можно собрать перебором, не
-- открывая объявление. Номера при этом не вечные: если хозяин перезаливает
-- фотографии, старые умирают, а новые продолжают нумерацию дальше — проверено
-- на объявлении, у которого снимки 2–8 за сутки стали 9–15.
IF COL_LENGTH('dbo.krisha_flats', 'photo_dir') IS NULL
  ALTER TABLE dbo.krisha_flats ADD photo_dir NVARCHAR(120) NULL;

-- Микрорайон: в Алматы и Астане это привычнее улицы, спрашивают «что есть в
-- Коктеме». Указан у трети адресов, поэтому отдельной колонкой, а не разбором
-- строки на каждый запрос.
IF COL_LENGTH('dbo.krisha_flats', 'mkr') IS NULL
  ALTER TABLE dbo.krisha_flats ADD mkr NVARCHAR(80) NULL;

-- Место из заголовка: «Абая 155 — Розыбакиева» или один перекрёсток без дома,
-- «Абая — Абая Розыбакиева». В поле addr улицы может не быть вовсе, а тут она
-- есть, и искать по ней хотят так же, как по району.
IF COL_LENGTH('dbo.krisha_flats', 'street') IS NULL
  ALTER TABLE dbo.krisha_flats ADD street NVARCHAR(160) NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_kflats_place' AND object_id = OBJECT_ID('dbo.krisha_flats'))
  CREATE INDEX IX_kflats_place ON dbo.krisha_flats (city, district, mkr);

-- Подробности со страницы объявления. Площадь кухни и высота потолков — сильные
-- различители: агент, перевыкладывая, их не переписывает. «Бывшее общежитие»
-- резко меняет цену. is_agent — оценка самой Крыши, и она расходится с
-- галочкой «от хозяина», которую ставит продавец.
IF COL_LENGTH('dbo.krisha_flats', 'kitchen') IS NULL
  ALTER TABLE dbo.krisha_flats ADD kitchen DECIMAL(6,2) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'ceiling') IS NULL
  ALTER TABLE dbo.krisha_flats ADD ceiling DECIMAL(4,2) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'toilet') IS NULL
  ALTER TABLE dbo.krisha_flats ADD toilet NVARCHAR(40) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'balcony') IS NULL
  ALTER TABLE dbo.krisha_flats ADD balcony NVARCHAR(60) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'parking') IS NULL
  ALTER TABLE dbo.krisha_flats ADD parking NVARCHAR(60) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'dorm') IS NULL
  ALTER TABLE dbo.krisha_flats ADD dorm BIT NULL;
-- «Квартира меблирована» отвечает не «да/нет», а «полностью», «частично»,
-- «без мебели». Булевой колонкой это не описать, а «частично» — как раз то,
-- что покупателю важно знать. Меняем тип: значений в ней всё равно не было.
IF COL_LENGTH('dbo.krisha_flats', 'furnished') IS NULL
  ALTER TABLE dbo.krisha_flats ADD furnished NVARCHAR(40) NULL;
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.krisha_flats')
           AND name = 'furnished' AND system_type_id = TYPE_ID('bit'))
  ALTER TABLE dbo.krisha_flats ALTER COLUMN furnished NVARCHAR(40) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'is_agent') IS NULL
  ALTER TABLE dbo.krisha_flats ADD is_agent BIT NULL;

-- Название улицы или микрорайона без номера дома. Номер есть только в карточке
-- поиска, на странице объявления его нет, поэтому сравнивать стороны можно
-- лишь по названию — зато адрес известен почти у всей базы, и в опознании
-- квартиры это сильнейший признак после площади.
IF COL_LENGTH('dbo.krisha_flats', 'street_key') IS NULL
  ALTER TABLE dbo.krisha_flats ADD street_key NVARCHAR(120) NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_flats_streetkey')
  CREATE INDEX IX_flats_streetkey ON dbo.krisha_flats (city, street_key);

-- Крыша отдаёт объявление структурой window.data: координаты дома и свои
-- же слаги адреса. Это надёжнее разбора русских строк — обе стороны получают
-- ровно одну и ту же строку, а координаты называют дом с точностью до метров.
-- user_type — вердикт самой Крыши о продавце, он расходится с галочкой
-- «от хозяина», которую ставит сам продавец.
IF COL_LENGTH('dbo.krisha_flats', 'lat') IS NULL
  ALTER TABLE dbo.krisha_flats ADD lat DECIMAL(11, 7) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'lon') IS NULL
  ALTER TABLE dbo.krisha_flats ADD lon DECIMAL(11, 7) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'street_slug') IS NULL
  ALTER TABLE dbo.krisha_flats ADD street_slug NVARCHAR(120) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'mkr_slug') IS NULL
  ALTER TABLE dbo.krisha_flats ADD mkr_slug NVARCHAR(120) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'user_type') IS NULL
  ALTER TABLE dbo.krisha_flats ADD user_type NVARCHAR(40) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'owner_name') IS NULL
  ALTER TABLE dbo.krisha_flats ADD owner_name NVARCHAR(120) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'complex_id') IS NULL
  ALTER TABLE dbo.krisha_flats ADD complex_id BIGINT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_flats_geo')
  CREATE INDEX IX_flats_geo ON dbo.krisha_flats (city, lat, lon);

-- То, что карточка выдачи отдаёт, а мы до сих пор выбрасывали. uuid — папка
-- снимков на CDN, она же ключ галереи. is_pro и метка «Срочно, торг» платные:
-- их ставит сам продавец, и по ним видно, кто перед нами. bumped_on — дата
-- последнего поднятия, она не равна дате публикации.
IF COL_LENGTH('dbo.krisha_flats', 'uuid') IS NULL
  ALTER TABLE dbo.krisha_flats ADD uuid NVARCHAR(40) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'is_pro') IS NULL
  ALTER TABLE dbo.krisha_flats ADD is_pro BIT NULL;
IF COL_LENGTH('dbo.krisha_flats', 'urgent') IS NULL
  ALTER TABLE dbo.krisha_flats ADD urgent BIT NULL;
IF COL_LENGTH('dbo.krisha_flats', 'label') IS NULL
  ALTER TABLE dbo.krisha_flats ADD label NVARCHAR(80) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'bumped_on') IS NULL
  ALTER TABLE dbo.krisha_flats ADD bumped_on NVARCHAR(40) NULL;

-- Объявление, как его отдала Крыша, без нашего разбора. Держим рядом с
-- карточкой: когда окажется, что полезно ещё какое-то поле, его можно будет
-- достать запросом к базе, а не двадцатью девятью тысячами обращений к Крыше.
IF COL_LENGTH('dbo.krisha_cards', 'advert_json') IS NULL
  ALTER TABLE dbo.krisha_cards ADD advert_json NVARCHAR(MAX) NULL;

-- Сколько раз страница объявления не отдалась. Нужно, чтобы очередь на
-- дочитывание двигалась: без счётчика те же неудачники попадали бы в начало
-- каждый раз и вытесняли непрочитанные — так уже было с фотографиями, копии
-- которых умерли.
--
-- Отдельной отметки «снято» нет намеренно. По коду ответа снятое от
-- придержанного не отличить: проверка показала, что одно и то же объявление
-- отдаёт то 404, то 468, а заведомо живое тоже отвечает 468. Объявить такое
-- снятым — значит похоронить живую квартиру.
IF COL_LENGTH('dbo.krisha_flats', 'card_tries') IS NULL
  ALTER TABLE dbo.krisha_flats ADD card_tries SMALLINT NULL;

-- Симметрично card_tries, но по другому сигналу: здесь не сервер не достучался
-- до страницы, а человек с юзерскриптом не нашёл на ней ни кнопки «Показать
-- телефон», ни капчи — типичный признак снятого объявления. Тот же счётчик,
-- а не флаг «снято», и по той же причине: наверняка не определить.
IF COL_LENGTH('dbo.krisha_flats', 'phone_tries') IS NULL
  ALTER TABLE dbo.krisha_flats ADD phone_tries SMALLINT NULL;

-- Ещё из того же JSON, из соседней ветки adverts[0].
--
-- expires_on — день, когда Крыша уберёт объявление в архив. Она называет это
-- «активно ещё 7 дней»; храним датой, а не остатком дней, потому что остаток
-- назавтра становится неправдой, а дата остаётся верной, и «что исчезнет
-- завтра» превращается в обычный запрос.
--
-- phones_nb — сколько у продавца номеров: иначе не узнать, все ли мы собрали.
-- is_edited — хозяин правил объявление: те двенадцать расхождений по площади
-- были именно правками. house_num — номер дома отдельным полем, а не концом
-- строки адреса.
IF COL_LENGTH('dbo.krisha_flats', 'house_num') IS NULL
  ALTER TABLE dbo.krisha_flats ADD house_num NVARCHAR(40) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'expires_on') IS NULL
  ALTER TABLE dbo.krisha_flats ADD expires_on DATE NULL;
IF COL_LENGTH('dbo.krisha_flats', 'days_live') IS NULL
  ALTER TABLE dbo.krisha_flats ADD days_live INT NULL;
IF COL_LENGTH('dbo.krisha_flats', 'phones_nb') IS NULL
  ALTER TABLE dbo.krisha_flats ADD phones_nb INT NULL;
IF COL_LENGTH('dbo.krisha_flats', 'phone_preview') IS NULL
  ALTER TABLE dbo.krisha_flats ADD phone_preview NVARCHAR(32) NULL;
IF COL_LENGTH('dbo.krisha_flats', 'is_edited') IS NULL
  ALTER TABLE dbo.krisha_flats ADD is_edited BIT NULL;
IF COL_LENGTH('dbo.krisha_flats', 'price_m2') IS NULL
  ALTER TABLE dbo.krisha_flats ADD price_m2 INT NULL;
IF COL_LENGTH('dbo.krisha_flats', 'owner_checked') IS NULL
  ALTER TABLE dbo.krisha_flats ADD owner_checked BIT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_flats_expires')
  CREATE INDEX IX_flats_expires ON dbo.krisha_flats (expires_on);

-- Объявления, которые Крыша не отдала: в «сегодняшних» они больше не всплывут,
-- поэтому досниаются в начале следующих прогонов.
IF OBJECT_ID('dbo.krisha_pending', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.krisha_pending (
    flat_id  BIGINT       NOT NULL PRIMARY KEY,
    city     NVARCHAR(40) NULL,
    tries    INT          NOT NULL CONSTRAINT DF_kpend_tries DEFAULT 1,
    last_try DATETIME2(0) NOT NULL CONSTRAINT DF_kpend_last  DEFAULT SYSUTCDATETIME()
  );
END
`;

// Полный поток недвижимости Крыши: не только квартиры хозяев на продажу, а
// всё — продажа и аренда, любой тип объекта, любой продавец. Проблема
// «агент вместо хозяина» есть везде, поэтому храним весь поток: разобранные
// поля для запросов + сам window.data (gzip) целиком, чтобы не открывать
// страницу второй раз, когда понадобится ещё какое-то поле.
const SCHEMA_OBJECTS = `
IF OBJECT_ID('dbo.krisha_objects', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.krisha_objects (
    id         BIGINT         NOT NULL PRIMARY KEY,   -- номер объявления
    deal       NVARCHAR(10)   NULL,   -- sale / rent
    prop       NVARCHAR(20)   NULL,   -- flat/house/commercial/land/garage/other
    user_type  NVARCHAR(20)   NULL,   -- owner/specialist/company/agent/complex
    city       NVARCHAR(40)   NULL,
    created_on DATE           NULL,   -- createdAt со страницы (настоящая дата)
    price      BIGINT         NULL,
    rooms      INT            NULL,
    area       DECIMAL(9,2)   NULL,
    lat        DECIMAL(11,7)  NULL,
    lon        DECIMAL(11,7)  NULL,
    title      NVARCHAR(300)  NULL,
    data_gz    VARBINARY(MAX) NULL,   -- gzip(window.data JSON)
    first_seen DATETIME2(0)   NOT NULL CONSTRAINT DF_kobj_first DEFAULT SYSUTCDATETIME(),
    last_seen  DATETIME2(0)   NOT NULL CONSTRAINT DF_kobj_last  DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_kobj_created ON dbo.krisha_objects (created_on DESC);
  CREATE INDEX IX_kobj_cat ON dbo.krisha_objects (deal, prop, city, user_type);
END
-- Поля для сопоставления «та же квартира» (добавляются к уже существующей
-- таблице). Этаж/этажность из заголовка, ЖК/район/улица/дом из advert.address.
IF COL_LENGTH('dbo.krisha_objects', 'floor')       IS NULL ALTER TABLE dbo.krisha_objects ADD floor INT NULL;
IF COL_LENGTH('dbo.krisha_objects', 'floors')      IS NULL ALTER TABLE dbo.krisha_objects ADD floors INT NULL;
IF COL_LENGTH('dbo.krisha_objects', 'complex_id')  IS NULL ALTER TABLE dbo.krisha_objects ADD complex_id BIGINT NULL;
IF COL_LENGTH('dbo.krisha_objects', 'district')    IS NULL ALTER TABLE dbo.krisha_objects ADD district NVARCHAR(120) NULL;
IF COL_LENGTH('dbo.krisha_objects', 'mkr')         IS NULL ALTER TABLE dbo.krisha_objects ADD mkr NVARCHAR(120) NULL;
IF COL_LENGTH('dbo.krisha_objects', 'street_slug') IS NULL ALTER TABLE dbo.krisha_objects ADD street_slug NVARCHAR(160) NULL;
IF COL_LENGTH('dbo.krisha_objects', 'house_num')   IS NULL ALTER TABLE dbo.krisha_objects ADD house_num NVARCHAR(40) NULL;
-- Год постройки, тип дома, санузел: из блока характеристик HTML (parseDetail),
-- иначе из текста описания. Вторичные null-tolerant поля для точности.
IF COL_LENGTH('dbo.krisha_objects', 'build_year')  IS NULL ALTER TABLE dbo.krisha_objects ADD build_year INT NULL;
IF COL_LENGTH('dbo.krisha_objects', 'house')       IS NULL ALTER TABLE dbo.krisha_objects ADD house NVARCHAR(60) NULL;
IF COL_LENGTH('dbo.krisha_objects', 'toilet')      IS NULL ALTER TABLE dbo.krisha_objects ADD toilet NVARCHAR(40) NULL;
-- added_on — дата последнего поднятия (addedAt со страницы); created_on — дата
-- создания. У старых строк заполняется лениво из data_gz (fillAddedOn).
IF COL_LENGTH('dbo.krisha_objects', 'added_on')    IS NULL ALTER TABLE dbo.krisha_objects ADD added_on DATE NULL;
-- Телефоны, снятые со страницы (человеком через капчу): цифрами через запятую
-- 7XXXXXXXXXX; phones_at — когда сняли. Очередь на съём — где phones пусто.
IF COL_LENGTH('dbo.krisha_objects', 'phones')      IS NULL ALTER TABLE dbo.krisha_objects ADD phones NVARCHAR(300) NULL;
IF COL_LENGTH('dbo.krisha_objects', 'phones_at')   IS NULL ALTER TABLE dbo.krisha_objects ADD phones_at DATETIME2(0) NULL;
-- Промахи плагина: phone_tries — сколько раз номер не снялся; phone_state —
-- чем кончилась последняя попытка (ok / archived / not_found / captcha / timeout /
-- no_phone / error, NULL — ещё не пробовали); phone_next_at — раньше этого
-- времени объект в очередь не отдаём (пауза после captcha/timeout/…).
IF COL_LENGTH('dbo.krisha_objects', 'phone_tries')   IS NULL ALTER TABLE dbo.krisha_objects ADD phone_tries SMALLINT NULL;
IF COL_LENGTH('dbo.krisha_objects', 'phone_state')   IS NULL ALTER TABLE dbo.krisha_objects ADD phone_state NVARCHAR(20) NULL;
IF COL_LENGTH('dbo.krisha_objects', 'phone_next_at') IS NULL ALTER TABLE dbo.krisha_objects ADD phone_next_at DATETIME2(0) NULL;
-- Учёт поиска оригинала-хозяина для каждого агентского объявления: когда
-- искали, сколько кандидатов нашли, лучший. По этим полям меряем, как растёт
-- эффективность инструмента день ото дня.
IF COL_LENGTH('dbo.krisha_objects', 'searched_at') IS NULL ALTER TABLE dbo.krisha_objects ADD searched_at DATETIME2(0) NULL;
IF COL_LENGTH('dbo.krisha_objects', 'match_count') IS NULL ALTER TABLE dbo.krisha_objects ADD match_count INT NULL;
IF COL_LENGTH('dbo.krisha_objects', 'match_top')   IS NULL ALTER TABLE dbo.krisha_objects ADD match_top BIGINT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_kobj_match' AND object_id = OBJECT_ID('dbo.krisha_objects'))
  CREATE INDEX IX_kobj_match ON dbo.krisha_objects (deal, prop, user_type, city, area);
-- EXEC у всех индексов ниже: они ссылаются на колонки, добавленные ALTER'ом
-- выше в этом же батче — прямой CREATE не скомпилируется (на чистой базе
-- колонок ещё нет на этапе разбора). EXEC откладывает компиляцию до
-- выполнения, когда ALTER'ы уже отработали.
-- Очередь на поиск: только неисканные.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_kobj_tosearch' AND object_id = OBJECT_ID('dbo.krisha_objects'))
  EXEC('CREATE INDEX IX_kobj_tosearch ON dbo.krisha_objects (searched_at) WHERE searched_at IS NULL');
-- Очередь на съём телефона: объекты без номера, по дате публикации.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_kobj_nophone' AND object_id = OBJECT_ID('dbo.krisha_objects'))
  EXEC('CREATE INDEX IX_kobj_nophone ON dbo.krisha_objects (created_on) WHERE phones IS NULL');
-- findObjects всегда ищет среди ХОЗЯЕВ — держим для них узкие фильтрованные
-- индексы (хозяева — меньшинство потока, индексы получаются небольшие):
--  по сделке/типу/городу/площади (главный фильтр),
--  по координатам (опознание дома),
--  по ЖК (второй путь опознания дома).
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_kobj_owner_cat' AND object_id = OBJECT_ID('dbo.krisha_objects'))
  EXEC('CREATE INDEX IX_kobj_owner_cat ON dbo.krisha_objects (deal, prop, city, area) WHERE user_type = ''owner''');
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_kobj_owner_geo' AND object_id = OBJECT_ID('dbo.krisha_objects'))
  EXEC('CREATE INDEX IX_kobj_owner_geo ON dbo.krisha_objects (lat, lon) WHERE user_type = ''owner'' AND lat IS NOT NULL');
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_kobj_owner_complex' AND object_id = OBJECT_ID('dbo.krisha_objects'))
  EXEC('CREATE INDEX IX_kobj_owner_complex ON dbo.krisha_objects (complex_id) WHERE user_type = ''owner'' AND complex_id IS NOT NULL');
`;

// Журнал находок: по каждому агентскому объявлению, где поиск дал кандидатов,
// пишем строку на каждого кандидата-хозяина — параметрический score и вердикт
// сравнения по фото (Gemini). human_ok оставляем под ручную проверку: человек
// потом смотрит, реально ли это та же квартира, и ставит галочку. По этому
// журналу видно, какая часть параметрических совпадений подтверждается фото.
const SCHEMA_MATCHLOG = `
IF OBJECT_ID('dbo.krisha_match_log', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.krisha_match_log (
    id          BIGINT IDENTITY(1,1) PRIMARY KEY,
    agent_id    BIGINT        NOT NULL,   -- искомое (агентское) объявление
    owner_id    BIGINT        NOT NULL,   -- кандидат-хозяин
    deal        NVARCHAR(10)  NULL,
    prop        NVARCHAR(20)  NULL,
    city        NVARCHAR(40)  NULL,
    param_score INT           NULL,       -- совпадение по параметрам
    photo_match BIT           NULL,       -- вердикт Gemini: та же квартира?
    photo_conf  FLOAT         NULL,
    photo_why   NVARCHAR(400) NULL,
    human_ok    BIT           NULL,       -- ручная проверка: null=не смотрели, 1=верно, 0=нет
    found_at    DATETIME2(0)  NOT NULL CONSTRAINT DF_kml_found DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_kml_agent  ON dbo.krisha_match_log (agent_id);
  CREATE INDEX IX_kml_review ON dbo.krisha_match_log (human_ok, found_at DESC);
END
`;

// --- Пользователи бота ------------------------------------------------------
//
// Телеграм присылает данные о человеке в каждом сообщении, и они меняются: имя
// правят, username берут и бросают. Поэтому храним и разобранные поля — по ним
// считаем, — и сырой объект целиком: набор полей у Телеграма со временем
// пополняется, и терять то, чего мы сегодня не знаем, незачем.
const SCHEMA_USERS = `
IF OBJECT_ID('dbo.users', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.users (
    id           BIGINT        NOT NULL PRIMARY KEY,   -- id пользователя в Телеграме
    chat_id      BIGINT        NULL,
    username     NVARCHAR(64)  NULL,
    first_name   NVARCHAR(128) NULL,
    last_name    NVARCHAR(128) NULL,
    lang         NVARCHAR(16)  NULL,
    is_premium   BIT           NULL,
    is_bot       BIT           NULL,
    joined_at    DATETIME2(0)  NOT NULL CONSTRAINT DF_users_joined DEFAULT SYSUTCDATETIME(),
    last_seen_at DATETIME2(0)  NOT NULL CONSTRAINT DF_users_seen   DEFAULT SYSUTCDATETIME(),
    searches     INT           NOT NULL CONSTRAINT DF_users_searches DEFAULT 0,
    contacts     INT           NOT NULL CONSTRAINT DF_users_contacts DEFAULT 0,
    raw          NVARCHAR(MAX) NULL
  );
  CREATE INDEX IX_users_joined ON dbo.users (joined_at DESC);
END

-- Журнал обращений. Нужен ради одной цифры, которую иначе не узнать: какая
-- доля присланных ссылок нашлась в базе. Пустой ответ — это не ошибка бота, а
-- нехватка покрытия, и видеть её надо в числах.
IF OBJECT_ID('dbo.bot_requests', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.bot_requests (
    id        BIGINT IDENTITY(1,1) PRIMARY KEY,
    at        DATETIME2(0)  NOT NULL CONSTRAINT DF_breq_at DEFAULT SYSUTCDATETIME(),
    user_id   BIGINT        NULL,
    kind      NVARCHAR(16)  NOT NULL,                  -- search | contact
    krisha_id BIGINT        NULL,                      -- что присылали
    flat_id   BIGINT        NULL,                      -- по какой квартире просили контакты
    found     BIT           NULL,                      -- нашлось ли хоть одно совпадение
    matches   INT           NULL,
    note      NVARCHAR(200) NULL
  );
  CREATE INDEX IX_breq_at ON dbo.bot_requests (at DESC);
  CREATE INDEX IX_breq_user ON dbo.bot_requests (user_id, at DESC);
END
`;

// составной: по одному clinic_id база всё равно пошла бы сортировать.
const SCHEMA_INDEXES = `
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_calls_clinic' AND object_id = OBJECT_ID('dbo.calls'))
  CREATE INDEX IX_calls_clinic ON dbo.calls (clinic_id, received_at DESC);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_clinics_tool_key')
  CREATE UNIQUE INDEX UX_clinics_tool_key ON dbo.clinics (tool_key) WHERE tool_key IS NOT NULL;
`;

async function migrate() {
  const pool = await getPool();
  await pool.request().batch(SCHEMA);
  await pool.request().batch(SCHEMA_KRISHA);
  await pool.request().batch(SCHEMA_OBJECTS);
  await pool.request().batch(SCHEMA_MATCHLOG);
  await pool.request().batch(SCHEMA_USERS);
  await pool.request().batch(SCHEMA_INDEXES); // после ALTER: колонки должны уже быть
  const r = await pool.request().query(
    "SELECT (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID('dbo.calls')) AS calls_cols," +
    " (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID('dbo.clinics')) AS clinics_cols"
  );
  const x = r.recordset[0];
  console.log("dbo.calls колонок:", x.calls_cols, "| dbo.clinics колонок:", x.clinics_cols);
}

// Звонок принадлежит клинике по номеру, на который позвонили. Если номер ещё
// не закреплён — пробуем по агенту. Не нашли — оставляем без клиники: лучше
// осиротевшая строка, чем чужие записи в чужом кабинете.
async function clinicIdForCall({ phone_number_id, agent_id }) {
  const pool = await getPool();
  if (phone_number_id) {
    const r = await pool
      .request()
      .input("p", sql.NVarChar(64), phone_number_id)
      .query("SELECT TOP 1 id FROM dbo.clinics WHERE phone_number_id = @p AND is_active = 1");
    if (r.recordset.length) return r.recordset[0].id;
  }
  if (agent_id) {
    const r = await pool
      .request()
      .input("a", sql.NVarChar(64), agent_id)
      .query("SELECT TOP 1 id FROM dbo.clinics WHERE agent_id = @a AND is_active = 1");
    if (r.recordset.length) return r.recordset[0].id;
  }
  return null;
}

// Весь список — для кабинета агента, который ведёт чужие клиники. Кабинет
// самой клиники этим не пользуется: там выборка идёт строго по организациям.
async function listClinics() {
  const pool = await getPool();
  const r = await pool.request().query(
    "SELECT id, org_id, name, agent_id, phone_number_id, public_number, is_active, created_at, " +
    "  CASE WHEN profile_json IS NULL OR profile_json = '' THEN 0 ELSE 1 END AS has_profile " +
    "FROM dbo.clinics ORDER BY id DESC"
  );
  return r.recordset;
}

// Клиника заводится один раз на организацию Clerk и потом только обновляется.
async function upsertClinic(c) {
  const pool = await getPool();
  const r = await pool
    .request()
    .input("org_id", sql.NVarChar(64), c.org_id)
    .input("name", sql.NVarChar(200), c.name || "")
    .input("phone_number_id", sql.NVarChar(64), c.phone_number_id || null)
    .input("agent_id", sql.NVarChar(64), c.agent_id || null)
    .input("public_number", sql.NVarChar(32), c.public_number || null)
    .input("telegram_chat_id", sql.NVarChar(64), c.telegram_chat_id || null)
    .query(`
      MERGE dbo.clinics AS t
      USING (SELECT @org_id AS org_id) AS s ON t.org_id = s.org_id
      WHEN MATCHED THEN UPDATE SET
        name = @name, phone_number_id = @phone_number_id, agent_id = @agent_id,
        public_number = @public_number, telegram_chat_id = @telegram_chat_id
      WHEN NOT MATCHED THEN INSERT
        (org_id, name, phone_number_id, agent_id, public_number, telegram_chat_id)
        VALUES (@org_id, @name, @phone_number_id, @agent_id, @public_number, @telegram_chat_id)
      OUTPUT inserted.id;
    `);
  return r.recordset[0].id;
}

// MERGE, а не INSERT: повторный вебхук по тому же разговору обновит строку,
// а не добавит вторую.
async function saveCall(c) {
  const pool = await getPool();
  await pool
    .request()
    .input("conversation_id", sql.NVarChar(64), c.conversation_id || "")
    .input("agent_id", sql.NVarChar(64), c.agent_id || null)
    .input("caller_number", sql.NVarChar(32), c.caller_number || null)
    .input("clinic_id", sql.Int, c.clinic_id || null)
    .input("phone_number_id", sql.NVarChar(64), c.phone_number_id || null)
    .input("agent_number", sql.NVarChar(32), c.agent_number || null)
    .input("direction", sql.NVarChar(16), c.direction || null)
    .input("duration_secs", sql.Int, c.duration_secs || 0)
    .input("client_name", sql.NVarChar(120), c.client_name || null)
    .input("client_phone", sql.NVarChar(32), c.client_phone || null)
    .input("service", sql.NVarChar(200), c.service || null)
    .input("desired_time", sql.NVarChar(120), c.desired_time || null)
    .input("is_booked", sql.Bit, c.is_booked ? 1 : 0)
    .input("is_urgent", sql.Bit, c.is_urgent ? 1 : 0)
    .input("summary", sql.NVarChar(sql.MAX), c.summary || null)
    .input("transcript", sql.NVarChar(sql.MAX), c.transcript || null)
    .input("raw", sql.NVarChar(sql.MAX), c.raw || null)
    .query(`
      MERGE dbo.calls AS t
      USING (SELECT @conversation_id AS conversation_id) AS s
        ON t.conversation_id = s.conversation_id
      WHEN MATCHED THEN UPDATE SET
        duration_secs = @duration_secs, client_name = @client_name,
        client_phone = @client_phone, service = @service,
        desired_time = @desired_time, is_booked = @is_booked,
        is_urgent = @is_urgent, summary = @summary,
        transcript = @transcript, raw = @raw,
        clinic_id = COALESCE(@clinic_id, t.clinic_id),
        phone_number_id = @phone_number_id, agent_number = @agent_number,
        direction = @direction
      WHEN NOT MATCHED THEN INSERT
        (conversation_id, agent_id, caller_number, duration_secs, client_name,
         client_phone, service, desired_time, is_booked, is_urgent, summary,
         transcript, raw, clinic_id, phone_number_id, agent_number, direction)
        VALUES
        (@conversation_id, @agent_id, @caller_number, @duration_secs, @client_name,
         @client_phone, @service, @desired_time, @is_booked, @is_urgent, @summary,
         @transcript, @raw, @clinic_id, @phone_number_id, @agent_number, @direction);
    `);
}


// Клиники, доступные пользователю: только те, чьи организации Clerk он состоит.
// Список идентификаторов приходит с сервера после проверки токена — из запроса
// его брать нельзя, иначе кабинет открывается по подобранному номеру.
async function clinicsByOrgIds(orgIds) {
  if (!orgIds || !orgIds.length) return [];
  const pool = await getPool();
  const req = pool.request();
  const names = orgIds.map((id, i) => {
    req.input("o" + i, sql.NVarChar(64), id);
    return "@o" + i;
  });
  const r = await req.query(
    "SELECT id, org_id, name, public_number FROM dbo.clinics " +
    "WHERE is_active = 1 AND org_id IN (" + names.join(",") + ")"
  );
  return r.recordset;
}

async function callsForClinics(clinicIds, { limit = 50, offset = 0 } = {}) {
  if (!clinicIds || !clinicIds.length) return [];
  const pool = await getPool();
  const req = pool.request();
  const names = clinicIds.map((id, i) => {
    req.input("c" + i, sql.Int, id);
    return "@c" + i;
  });
  req.input("lim", sql.Int, Math.min(Number(limit) || 50, 200));
  req.input("off", sql.Int, Math.max(Number(offset) || 0, 0));
  const r = await req.query(
    "SELECT id, conversation_id, received_at, duration_secs, direction, " +
    "caller_number, client_name, client_phone, service, desired_time, " +
    "is_booked, is_urgent, summary, clinic_id " +
    "FROM dbo.calls WHERE clinic_id IN (" + names.join(",") + ") " +
    "ORDER BY received_at DESC OFFSET @off ROWS FETCH NEXT @lim ROWS ONLY"
  );
  return r.recordset;
}

// Один звонок с расшифровкой — но только если он принадлежит клинике этого
// пользователя. Проверку владения делаем в самом запросе, а не после.
async function callForClinics(conversationId, clinicIds) {
  if (!clinicIds || !clinicIds.length) return null;
  const pool = await getPool();
  const req = pool.request();
  const names = clinicIds.map((id, i) => {
    req.input("c" + i, sql.Int, id);
    return "@c" + i;
  });
  req.input("conv", sql.NVarChar(64), conversationId);
  const r = await req.query(
    "SELECT TOP 1 conversation_id, received_at, duration_secs, direction, " +
    "caller_number, client_name, client_phone, service, desired_time, " +
    "is_booked, is_urgent, summary, transcript, clinic_id, demo_public " +
    "FROM dbo.calls WHERE conversation_id = @conv AND clinic_id IN (" + names.join(",") + ")"
  );
  return r.recordset[0] || null;
}

// ---------------------------------------------------------------------------
// Анкета клиники и её агент.

async function clinicById(clinicId) {
  const pool = await getPool();
  const r = await pool
    .request()
    .input("id", sql.Int, clinicId)
    .query(
      "SELECT TOP 1 id, org_id, name, public_number, phone_number_id, agent_id, " +
      "wa_session, profile_json, profile_saved_at, agent_built_at FROM dbo.clinics WHERE id = @id"
    );
  return r.recordset[0] || null;
}

async function saveClinicProfile(clinicId, profile) {
  const pool = await getPool();
  await pool
    .request()
    .input("id", sql.Int, clinicId)
    .input("json", sql.NVarChar(sql.MAX), JSON.stringify(profile))
    // Название клиники живёт и в анкете, и в колонке: колонку видно в кабинете
    // и в отчётах, и расходиться они не должны.
    .input("name", sql.NVarChar(200), String(profile.name || "").slice(0, 200) || null)
    .query(
      "UPDATE dbo.clinics SET profile_json = @json, profile_saved_at = SYSUTCDATETIME(), " +
      "name = COALESCE(@name, name) WHERE id = @id"
    );
}

async function setClinicAgent(clinicId, agentId) {
  const pool = await getPool();
  await pool
    .request()
    .input("id", sql.Int, clinicId)
    .input("agent", sql.NVarChar(64), agentId)
    .query("UPDATE dbo.clinics SET agent_id = @agent, agent_built_at = SYSUTCDATETIME() WHERE id = @id");
}

// Клиника по ключу инструмента. Ключ приходит от ElevenLabs вместе с вызовом
// инструмента — это единственное, чем звонок себя называет.
async function clinicByToolKey(k) {
  if (!k) return null;
  const pool = await getPool();
  const r = await pool
    .request()
    .input("k", sql.NVarChar(64), String(k))
    .query(
      // Сессия шлюза здесь же: по этому ключу приходит переписка, и отвечать
      // придётся из сессии этой клиники — без неё ответ уходить некуда.
      "SELECT TOP 1 id, name, profile_json, wa_session FROM dbo.clinics " +
      "WHERE tool_key = @k AND is_active = 1"
    );
  return r.recordset[0] || null;
}

// Ключ выдаём один раз и больше не меняем: он зашит в конфигурацию агента.
async function ensureToolKey(clinicId) {
  const pool = await getPool();
  const cur = await pool.request().input("id", sql.Int, clinicId)
    .query("SELECT tool_key FROM dbo.clinics WHERE id = @id");
  const have = cur.recordset[0] && cur.recordset[0].tool_key;
  if (have) return have;
  const key = require("crypto").randomBytes(24).toString("base64url");
  await pool.request().input("id", sql.Int, clinicId).input("k", sql.NVarChar(64), key)
    .query("UPDATE dbo.clinics SET tool_key = @k WHERE id = @id");
  return key;
}

// ---------------------------------------------------------------------------
// Пул номеров.

async function numbersByStatus(status) {
  const pool = await getPool();
  const req = pool.request();
  let where = "";
  if (status) { req.input("s", sql.NVarChar(16), status); where = "WHERE status = @s"; }
  const r = await req.query(
    "SELECT id, number, provider, status, phone_number_id, pbx_extension, " +
    "clinic_id, note, created_at, assigned_at FROM dbo.numbers " + where +
    " ORDER BY status, number"
  );
  return r.recordset;
}

// Заводит номер в пул или обновляет то, что о нём известно. Статус трогаем
// только если он передан: провизионер вызывает функцию дважды, и второй вызов
// не должен вернуть выданный номер обратно в свободные.
async function upsertNumber(n) {
  const pool = await getPool();
  const r = await pool
    .request()
    .input("number", sql.NVarChar(32), n.number)
    .input("provider", sql.NVarChar(32), n.provider || "zadarma")
    .input("status", sql.NVarChar(16), n.status || null)
    .input("phone_number_id", sql.NVarChar(64), n.phone_number_id || null)
    .input("pbx_extension", sql.NVarChar(32), n.pbx_extension || null)
    .input("note", sql.NVarChar(200), n.note || null)
    .query(`
      MERGE dbo.numbers AS t
      USING (SELECT @number AS number) AS s ON t.number = s.number
      WHEN MATCHED THEN UPDATE SET
        provider = @provider,
        status = COALESCE(@status, t.status),
        phone_number_id = COALESCE(@phone_number_id, t.phone_number_id),
        pbx_extension = COALESCE(@pbx_extension, t.pbx_extension),
        note = COALESCE(@note, t.note)
      WHEN NOT MATCHED THEN INSERT
        (number, provider, status, phone_number_id, pbx_extension, note)
        VALUES (@number, @provider, COALESCE(@status, 'preparing'),
                @phone_number_id, @pbx_extension, @note)
      OUTPUT inserted.id;
    `);
  return r.recordset[0].id;
}

// Выдаёт номер клинике. Условие status = 'free' стоит внутри UPDATE нарочно:
// проверка отдельным SELECT оставила бы зазор, в котором две клиники,
// нажавшие «выбрать» одновременно, получили бы один номер.
async function assignNumber(number, clinicId) {
  const pool = await getPool();
  const r = await pool
    .request()
    .input("number", sql.NVarChar(32), number)
    .input("clinic", sql.Int, clinicId)
    .query(
      "UPDATE dbo.numbers SET status = 'assigned', clinic_id = @clinic, " +
      "assigned_at = SYSUTCDATETIME() " +
      "OUTPUT inserted.id, inserted.number, inserted.phone_number_id, inserted.pbx_extension " +
      "WHERE number = @number AND status = 'free'"
    );
  if (!r.recordset.length) return null; // уже занят или ещё не готов
  const taken = r.recordset[0];

  // Клиника ищет свои звонки по phone_number_id, поэтому переставляем и его.
  await pool
    .request()
    .input("pid", sql.NVarChar(64), taken.phone_number_id)
    .input("num", sql.NVarChar(32), taken.number)
    .input("clinic", sql.Int, clinicId)
    .query("UPDATE dbo.clinics SET phone_number_id = @pid, public_number = @num WHERE id = @clinic");
  return taken;
}

async function releaseNumber(number) {
  const pool = await getPool();
  const r = await pool
    .request()
    .input("number", sql.NVarChar(32), number)
    .query(
      "UPDATE dbo.clinics SET phone_number_id = NULL, public_number = NULL " +
      "WHERE phone_number_id = (SELECT phone_number_id FROM dbo.numbers WHERE number = @number);" +
      "UPDATE dbo.numbers SET status = 'free', clinic_id = NULL, assigned_at = NULL " +
      "OUTPUT inserted.number WHERE number = @number"
    );
  return r.recordset.length ? r.recordset[0].number : null;
}

async function setClinicWaSession(clinicId, session) {
  const pool = await getPool();
  await pool
    .request()
    .input("id", sql.Int, clinicId)
    .input("s", sql.NVarChar(64), session || null)
    .query("UPDATE dbo.clinics SET wa_session = @s WHERE id = @id");
}

async function saveZadarmaEvent(event, fields) {
  const pool = await getPool();
  await pool
    .request()
    .input("event", sql.NVarChar(64), String(event || "").slice(0, 64))
    .input("fields", sql.NVarChar(sql.MAX), JSON.stringify(fields || {}))
    .query("INSERT INTO dbo.zadarma_events (event, fields) VALUES (@event, @fields)");
}

// --- Журнал звонков: одна строка на звонок из событий АТС Zadarma ----------
// Вебхук присылает по 3–4 события на звонок (START / INTERNAL / ANSWER / END),
// все они уже лежат сырыми в zadarma_events. Здесь — сводная строка по
// pbx_call_id: кто звонил, куда, когда, ответили ли, сколько говорили.
const SCHEMA_CALLS = `
IF OBJECT_ID('dbo.phone_calls', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.phone_calls (
    pbx_call_id   NVARCHAR(64)  NOT NULL PRIMARY KEY,
    direction     NVARCHAR(4)   NULL,    -- in / out
    caller        NVARCHAR(32)  NULL,    -- кто звонил (caller_id)
    did           NVARCHAR(32)  NULL,    -- на какой наш номер (called_did)
    internal      NVARCHAR(16)  NULL,    -- внутренний номер АТС, куда ушёл звонок
    destination   NVARCHAR(32)  NULL,
    started_at    DATETIME2(0)  NULL,
    answered_at   DATETIME2(0)  NULL,
    ended_at      DATETIME2(0)  NULL,
    duration_secs INT           NULL,
    disposition   NVARCHAR(32)  NULL,    -- answered / busy / cancel / no answer / failed…
    status_code   NVARCHAR(16)  NULL,
    recorded      BIT           NULL,
    rec_id        NVARCHAR(64)  NULL,
    updated_at    DATETIME2(0)  NOT NULL CONSTRAINT DF_pcalls_upd DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_pcalls_started ON dbo.phone_calls (started_at DESC);
END
IF COL_LENGTH('dbo.phone_calls', 'note') IS NULL ALTER TABLE dbo.phone_calls ADD note NVARCHAR(400) NULL;
-- Что мы отправили звонившим: по одной строке на отправку. Канал — sms,
-- позже whatsapp и голос. Статус доставки приходит от провайдера позже,
-- поэтому строка заводится сразу со status = queued и обновляется по sid.
IF OBJECT_ID('dbo.outreach', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.outreach (
    id          BIGINT IDENTITY(1,1) PRIMARY KEY,
    phone       NVARCHAR(20)  NOT NULL,   -- 11 цифр, как caller в phone_calls
    channel     NVARCHAR(16)  NOT NULL,   -- sms | whatsapp | voice
    sent_at     DATETIME2(0)  NOT NULL CONSTRAINT DF_outreach_sent DEFAULT SYSUTCDATETIME(),
    provider_id NVARCHAR(64)  NULL,       -- sid сообщения у провайдера
    status      NVARCHAR(32)  NULL,       -- queued / sent / delivered / failed / undelivered
    error       NVARCHAR(200) NULL,
    text        NVARCHAR(400) NULL,
    call_id     NVARCHAR(64)  NULL,       -- из какого звонка нажали
    updated_at  DATETIME2(0)  NOT NULL CONSTRAINT DF_outreach_upd DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_outreach_phone ON dbo.outreach (phone, sent_at DESC);
  CREATE INDEX IX_outreach_sid ON dbo.outreach (provider_id);
END
`;
let callsReady = false, callsReadyPromise = null, callsFailedAt = 0;
async function ensureCalls() {
  if (callsReady) return;
  if (callsFailedAt && Date.now() - callsFailedAt < DDL_RETRY_MS) throw new Error("миграция схемы недавно сорвалась — пауза");
  if (!callsReadyPromise) {
    callsReadyPromise = (async () => {
      const p = await ddlPool();
      await p.request().batch(SCHEMA_CALLS);
      callsReady = true;
    })().catch((e) => { callsReadyPromise = null; callsFailedAt = Date.now(); throw e; });
  }
  await callsReadyPromise;
}

// Zadarma отдаёт call_start как «YYYY-MM-DD HH:MM:SS» по времени аккаунта;
// сами события мы получаем сразу, так что момент получения точнее.
async function upsertPhoneCall(event, f) {
  const ev = String(event || "");
  const id = String((f && (f.pbx_call_id || f.call_id)) || "").slice(0, 64);
  if (!id) return null;
  const out = ev.startsWith("NOTIFY_OUT");
  const now = new Date();
  const pool = await getPool();
  await ensureCalls();
  const num = (v) => (v == null || v === "" ? null : String(v).slice(0, 32));
  await pool.request()
    .input("id", sql.NVarChar(64), id)
    .input("dir", sql.NVarChar(4), out ? "out" : "in")
    .input("caller", sql.NVarChar(32), num(f.caller_id))
    .input("did", sql.NVarChar(32), num(f.called_did))
    .input("internal", sql.NVarChar(16), f.internal == null ? null : String(f.internal).slice(0, 16))
    .input("dest", sql.NVarChar(32), num(f.destination))
    .input("started", sql.DateTime2, /START$/.test(ev) ? now : null)
    .input("answered", sql.DateTime2, /ANSWER$/.test(ev) ? now : null)
    .input("ended", sql.DateTime2, /END$/.test(ev) ? now : null)
    .input("dur", sql.Int, f.duration == null || f.duration === "" ? null : Number(f.duration))
    .input("disp", sql.NVarChar(32), f.disposition ? String(f.disposition).slice(0, 32) : null)
    .input("code", sql.NVarChar(16), f.status_code ? String(f.status_code).slice(0, 16) : null)
    .input("rec", sql.Bit, f.is_recorded == null || f.is_recorded === "" ? null : (String(f.is_recorded) === "1" ? 1 : 0))
    .input("recid", sql.NVarChar(64), f.call_id_with_rec ? String(f.call_id_with_rec).slice(0, 64) : null)
    .query(`
      MERGE dbo.phone_calls AS t USING (SELECT @id AS pbx_call_id) AS s ON t.pbx_call_id = s.pbx_call_id
      WHEN MATCHED THEN UPDATE SET
        direction = COALESCE(t.direction, @dir), caller = COALESCE(t.caller, @caller), did = COALESCE(t.did, @did),
        internal = COALESCE(@internal, t.internal), destination = COALESCE(@dest, t.destination),
        started_at = COALESCE(t.started_at, @started), answered_at = COALESCE(t.answered_at, @answered),
        ended_at = COALESCE(@ended, t.ended_at), duration_secs = COALESCE(@dur, t.duration_secs),
        disposition = COALESCE(@disp, t.disposition), status_code = COALESCE(@code, t.status_code),
        recorded = COALESCE(@rec, t.recorded), rec_id = COALESCE(@recid, t.rec_id), updated_at = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN INSERT
        (pbx_call_id, direction, caller, did, internal, destination, started_at, answered_at, ended_at,
         duration_secs, disposition, status_code, recorded, rec_id)
        VALUES (@id, @dir, @caller, @did, @internal, @dest, COALESCE(@started, SYSUTCDATETIME()), @answered, @ended,
         @dur, @disp, @code, @rec, @recid);`);
  return id;
}

// Номера из пула агента (dbo.numbers), цифрами: звонки на них — сценарий
// клиник с ElevenLabs, а не личный журнал; их не показываем в уведомлениях
// и можно исключить из выгрузки.
async function agentDids() {
  const pool = await getPool();
  const r = await pool.request().query("SELECT number FROM dbo.numbers WHERE status <> 'retired'");
  return new Set(r.recordset.map((x) => String(x.number || "").replace(/D/g, "")).filter(Boolean));
}

// mineOnly — без звонков на номера агента.
async function phoneCalls(days, limit, mineOnly) {
  const pool = await getPool();
  await ensureCalls();
  const r = await pool.request()
    .input("d", sql.Int, Math.min(365, Math.max(1, Number(days) || 7)))
    .input("n", sql.Int, Math.min(2000, Math.max(1, Number(limit) || 200)))
    .query(`
      SELECT TOP (@n) pbx_call_id, direction, caller, did, internal, destination, started_at, answered_at, ended_at,
        duration_secs, disposition, recorded, rec_id, note
      FROM dbo.phone_calls
      WHERE started_at >= DATEADD(day, -@d, SYSUTCDATETIME())
        ${mineOnly ? "AND (did IS NULL OR did NOT IN (SELECT REPLACE(REPLACE(number, '+', ''), ' ', '') FROM dbo.numbers WHERE status <> 'retired'))" : ""}
      ORDER BY started_at DESC`);
  return r.recordset;
}

// Заметка к звонку (страница журнала): что сделали по этому контакту.
async function setCallNote(pbxCallId, note) {
  const pool = await getPool();
  await ensureCalls();
  await pool.request().input("id", sql.NVarChar(64), String(pbxCallId).slice(0, 64))
    .input("note", sql.NVarChar(400), note ? String(note).slice(0, 400) : null)
    .query("UPDATE dbo.phone_calls SET note = @note WHERE pbx_call_id = @id");
}

// Объявления Крыши по номерам звонивших: если хозяин звонит сам, агент сразу
// видит его объявление. Номера — 11 цифр; поиск по подстроке в phones, по
// 20 номеров на запрос (строк с номером десятки тысяч, это быстро).
async function listingsByPhones(numbers) {
  const nums = [...new Set((numbers || []).map((x) => String(x || "").replace(/\D/g, "")).filter((x) => x.length === 11))];
  const out = {};
  if (!nums.length) return out;
  const pool = await getPool();
  await ensureList(pool);
  for (let i = 0; i < nums.length; i += 20) {
    const chunk = nums.slice(i, i + 20);
    const req = pool.request();
    const conds = chunk.map((n, k) => { req.input("p" + k, sql.NVarChar(20), "%" + n + "%"); return "phones LIKE @p" + k; });
    const r = await req.query("SELECT id, title, price, city, deal, prop, storage, phones FROM dbo.krisha_list WHERE phones IS NOT NULL AND (" + conds.join(" OR ") + ")");
    for (const row of r.recordset) for (const n of chunk) if (String(row.phones).includes(n)) (out[n] = out[n] || []).push({ id: String(row.id), title: row.title, price: row.price, city: row.city, deal: row.deal, storage: row.storage });
  }
  return out;
}

// Сколько живых объявлений на каждом номере — для отсева посредников в Instagram.
// Поиск по подстроке «phones LIKE %номер%» сканировал ~940 тыс. строк и под
// нагрузкой шёл 20+ секунд (таймаут запроса — 15): с 23.10 подбор кандидатов
// падал и автопостинг молчал. Раз в 30 минут читаем номера живых объявлений
// (~165 тыс. строк, секунды) и считаем в памяти.
let livePhones = { at: 0, map: null, p: null };
async function livePhoneCounts() {
  if (livePhones.map && Date.now() - livePhones.at < 30 * 60e3) return livePhones.map;
  if (!livePhones.p) {
    livePhones.p = (async () => {
      const pool = await ddlPool();
      const rows = (await pool.request().query("SELECT phones FROM dbo.krisha_list WITH (NOLOCK) WHERE phones IS NOT NULL AND storage = 'live'")).recordset;
      const m = new Map();
      for (const r of rows) for (const n of String(r.phones).split(",")) { const d = n.replace(/\D/g, ""); if (d.length === 11) m.set(d, (m.get(d) || 0) + 1); }
      livePhones = { at: Date.now(), map: m, p: null };
      return m;
    })().catch((e) => { livePhones.p = null; throw e; });
  }
  return livePhones.p;
}

// Последняя отправка по каждому номеру (страница звонков): номер → строка.
async function outreachByPhones(numbers) {
  const nums = [...new Set((numbers || []).map((x) => String(x || "").replace(/\D/g, "")).filter((x) => x.length === 11))];
  const out = {};
  if (!nums.length) return out;
  const pool = await getPool();
  await ensureCalls();
  for (let i = 0; i < nums.length; i += 50) {
    const chunk = nums.slice(i, i + 50);
    const req = pool.request();
    chunk.forEach((n, k) => req.input("p" + k, sql.NVarChar(20), n));
    const r = await req.query(`
      SELECT phone, channel, sent_at, status, error, provider_id
      FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY phone, channel ORDER BY sent_at DESC) AS rn
            FROM dbo.outreach WHERE phone IN (${chunk.map((_, k) => "@p" + k).join(",")})) t
      WHERE rn = 1`);
    for (const row of r.recordset) (out[row.phone] = out[row.phone] || {})[row.channel] = {
      at: row.sent_at, status: row.status, error: row.error, sid: row.provider_id };
  }
  return out;
}

async function outreachAdd(x) {
  const pool = await getPool();
  await ensureCalls();
  const r = await pool.request()
    .input("phone", sql.NVarChar(20), String(x.phone).replace(/\D/g, "").slice(0, 20))
    .input("ch", sql.NVarChar(16), x.channel || "sms")
    .input("sid", sql.NVarChar(64), x.sid ? String(x.sid).slice(0, 64) : null)
    .input("st", sql.NVarChar(32), x.status ? String(x.status).slice(0, 32) : null)
    .input("err", sql.NVarChar(200), x.error ? String(x.error).slice(0, 200) : null)
    .input("text", sql.NVarChar(400), x.text ? String(x.text).slice(0, 400) : null)
    .input("call", sql.NVarChar(64), x.callId ? String(x.callId).slice(0, 64) : null)
    .query(`INSERT INTO dbo.outreach (phone, channel, provider_id, status, error, text, call_id)
            OUTPUT INSERTED.id, INSERTED.sent_at
            VALUES (@phone, @ch, @sid, @st, @err, @text, @call)`);
  return r.recordset[0];
}

// Статус от провайдера по sid. Возвращает номер, чтобы страница знала, кого обновить.
async function outreachSetStatus(sid, status, error) {
  const pool = await getPool();
  await ensureCalls();
  const r = await pool.request()
    .input("sid", sql.NVarChar(64), String(sid).slice(0, 64))
    .input("st", sql.NVarChar(32), String(status || "").slice(0, 32))
    .input("err", sql.NVarChar(200), error ? String(error).slice(0, 200) : null)
    .query(`UPDATE dbo.outreach SET status = @st, error = ISNULL(@err, error), updated_at = SYSUTCDATETIME()
            OUTPUT INSERTED.phone WHERE provider_id = @sid`);
  return r.recordset[0] ? r.recordset[0].phone : null;
}

async function lastZadarmaEvents(limit) {
  const pool = await getPool();
  const r = await pool
    .request()
    .input("n", sql.Int, Math.min(Number(limit) || 20, 100))
    .query("SELECT TOP (@n) id, received_at, event, fields FROM dbo.zadarma_events ORDER BY id DESC");
  return r.recordset;
}

// --- Крыша: запись ---------------------------------------------------------

// Объявление могло попасться нам вчера и снова сегодня: тогда обновляем цену и
// отметку «видели», а дату публикации и первую встречу не трогаем.
async function saveFlat(f) {
  const pool = await getPool();
  await pool.request()
    .input("id", sql.BigInt, Number(f.id))
    .input("city", sql.NVarChar(40), f.city || null)
    .input("rooms", sql.Int, f.rooms || null)
    .input("area", sql.Decimal(7, 2), f.area || null)
    .input("floor", sql.Int, f.floor || null)
    .input("floors", sql.Int, f.floors || null)
    .input("year", sql.Int, f.year || null)
    .input("house", sql.NVarChar(60), f.house || null)
    .input("complex", sql.NVarChar(160), f.complex || null)
    .input("cond", sql.NVarChar(80), f.cond || null)
    .input("district", sql.NVarChar(100), f.district || null)
    .input("price", sql.BigInt, f.price || null)
    .input("addr", sql.NVarChar(300), f.addr || null)
    .input("title", sql.NVarChar(300), f.title || null)
    .input("photos", sql.Int, f.photos || null)
    .input("photo1", sql.NVarChar(300), f.ph1 || null)
    .input("dir", sql.NVarChar(120), f.photoDir || null)
    .input("mkr", sql.NVarChar(80), f.mkr || null)
    .input("street", sql.NVarChar(160), f.street || null)
    .input("skey", sql.NVarChar(120), f.streetKey || null)
    .input("lat", sql.Decimal(11, 7), f.lat == null ? null : Number(f.lat))
    .input("lon", sql.Decimal(11, 7), f.lon == null ? null : Number(f.lon))
    .input("sslug", sql.NVarChar(120), f.streetSlug || null)
    .input("mslug", sql.NVarChar(120), f.mkrSlug || null)
    .input("utype", sql.NVarChar(40), f.userType || null)
    .input("oname", sql.NVarChar(120), f.ownerName || null)
    .input("cxid", sql.BigInt, f.complexId == null ? null : Number(f.complexId))
    .input("uuid", sql.NVarChar(40), f.uuid || null)
    .input("pro", sql.Bit, f.isPro == null ? null : (f.isPro ? 1 : 0))
    .input("urg", sql.Bit, f.urgent == null ? null : (f.urgent ? 1 : 0))
    .input("label", sql.NVarChar(80), f.label || null)
    .input("bump", sql.NVarChar(40), f.bumped || null)
    .input("hnum", sql.NVarChar(40), f.houseNum || null)
    .input("exp", sql.Date, f.expiresOn || null)
    .input("dlive", sql.Int, f.daysLive == null ? null : Number(f.daysLive))
    .input("pnb", sql.Int, f.phonesNb == null ? null : Number(f.phonesNb))
    .input("ppre", sql.NVarChar(32), f.phonePreview || null)
    .input("edit", sql.Bit, f.isEdited == null ? null : (f.isEdited ? 1 : 0))
    .input("pm2", sql.Int, f.priceM2 == null ? null : Number(f.priceM2))
    .input("ochk", sql.Bit, f.ownerChecked == null ? null : (f.ownerChecked ? 1 : 0))
    .input("kitchen", sql.Decimal(6, 2), f.kitchen == null ? null : f.kitchen)
    .input("ceiling", sql.Decimal(4, 2), f.ceiling == null ? null : f.ceiling)
    .input("toilet", sql.NVarChar(40), f.toilet || null)
    .input("balcony", sql.NVarChar(60), f.balcony || null)
    .input("parking", sql.NVarChar(60), f.parking || null)
    .input("dorm", sql.Bit, f.dorm == null ? null : f.dorm)
    .input("furnished", sql.NVarChar(40), f.furnished || null)
    .input("agent", sql.Bit, f.isAgent == null ? null : f.isAgent)
    .input("posted", sql.Date, f.created || null)
    .query(`
      MERGE dbo.krisha_flats AS t
      USING (SELECT @id AS id) AS s ON t.id = s.id
      WHEN MATCHED THEN UPDATE SET
        price = COALESCE(@price, t.price), title = COALESCE(@title, t.title),
        photos = COALESCE(@photos, t.photos), last_seen = SYSUTCDATETIME(),
        -- Сначала квартира может попасть из выдачи, без года и даты
        -- публикации, а потом из карточки объявления — с ними. Пустое
        -- заполняем, заполненное не затираем.
        floor = COALESCE(t.floor, @floor), floors = COALESCE(t.floors, @floors),
        build_year = COALESCE(t.build_year, @year), house = COALESCE(t.house, @house),
        complex = COALESCE(t.complex, @complex), cond = COALESCE(t.cond, @cond),
        addr = COALESCE(t.addr, @addr), photo1 = COALESCE(t.photo1, @photo1),
        photo_dir = COALESCE(t.photo_dir, @dir), mkr = COALESCE(t.mkr, @mkr),
        street = COALESCE(t.street, @street),
        -- Ключ адреса пересчитываем всегда: правило разбора мы уточняем, а
        -- сравнение двух сторон должно идти по одной и той же его версии.
        street_key = COALESCE(@skey, t.street_key),
        lat = COALESCE(@lat, t.lat), lon = COALESCE(@lon, t.lon),
        street_slug = COALESCE(@sslug, t.street_slug), mkr_slug = COALESCE(@mslug, t.mkr_slug),
        user_type = COALESCE(@utype, t.user_type), owner_name = COALESCE(@oname, t.owner_name),
        complex_id = COALESCE(@cxid, t.complex_id),
        uuid = COALESCE(@uuid, t.uuid), is_pro = COALESCE(@pro, t.is_pro),
        -- Метка платная и снимается вместе с оплатой, поэтому не COALESCE:
        -- «была срочной месяц назад» — не то же, что «срочная сейчас».
        urgent = @urg, label = @label, bumped_on = COALESCE(@bump, t.bumped_on),
        house_num = COALESCE(@hnum, t.house_num),
        -- Срок жизни и число прожитых дней не COALESCE: объявление продлевают,
        -- и вчерашний срок — уже неправда.
        expires_on = COALESCE(@exp, t.expires_on), days_live = COALESCE(@dlive, t.days_live),
        phones_nb = COALESCE(@pnb, t.phones_nb), phone_preview = COALESCE(@ppre, t.phone_preview),
        is_edited = COALESCE(@edit, t.is_edited), price_m2 = COALESCE(@pm2, t.price_m2),
        owner_checked = COALESCE(@ochk, t.owner_checked),
        kitchen = COALESCE(t.kitchen, @kitchen), ceiling = COALESCE(t.ceiling, @ceiling),
        toilet = COALESCE(t.toilet, @toilet), balcony = COALESCE(t.balcony, @balcony),
        parking = COALESCE(t.parking, @parking), dorm = COALESCE(t.dorm, @dorm),
        furnished = COALESCE(t.furnished, @furnished), is_agent = COALESCE(t.is_agent, @agent),
        posted_on = COALESCE(t.posted_on, @posted)
      WHEN NOT MATCHED THEN INSERT
        (id, city, rooms, area, floor, floors, build_year, house, complex, cond,
         district, price, addr, title, photos, photo1, photo_dir, mkr, street, street_key, posted_on,
         lat, lon, street_slug, mkr_slug, user_type, owner_name, complex_id,
         uuid, is_pro, urgent, label, bumped_on,
         house_num, expires_on, days_live, phones_nb, phone_preview, is_edited, price_m2, owner_checked,
         kitchen, ceiling, toilet, balcony, parking, dorm, furnished, is_agent)
      VALUES
        (@id, @city, @rooms, @area, @floor, @floors, @year, @house, @complex, @cond,
         @district, @price, @addr, @title, @photos, @photo1, @dir, @mkr, @street, @skey, @posted,
         @lat, @lon, @sslug, @mslug, @utype, @oname, @cxid,
         @uuid, @pro, @urg, @label, @bump,
         @hnum, @exp, @dlive, @pnb, @ppre, @edit, @pm2, @ochk,
         @kitchen, @ceiling, @toilet, @balcony, @parking, @dorm, @furnished, @agent);`);
}

// Какие из этих объявлений у нас уже есть. Нужно перед снятием карточек: за
// сутки прогон может пройти дважды, и второй раз читать то же самое незачем.
async function knownIds(ids) {
  const list = (ids || []).map((x) => Number(x)).filter(Boolean);
  if (!list.length) return new Set();
  const pool = await getPool();
  const have = new Set();
  // Пачками: список параметров в запросе не бесконечный.
  for (let i = 0; i < list.length; i += 200) {
    const chunk = list.slice(i, i + 200);
    const req = pool.request();
    const names = chunk.map((id, n) => { req.input("i" + n, sql.BigInt, id); return "@i" + n; });
    const r = await req.query("SELECT id FROM dbo.krisha_flats WHERE id IN (" + names.join(",") + ")");
    r.recordset.forEach((x) => have.add(String(x.id)));
  }
  return have;
}

async function saveFlats(list) {
  let ok = 0;
  for (const f of list || []) {
    try { await saveFlat(f); ok++; } catch (e) { console.log("[крыша] не записал " + f.id + ": " + e.message); }
  }
  return ok;
}

// «8 705…» и «+7 705…» — один и тот же номер, и лечь он должен одной строкой.
// Приводим здесь, а не у вызывающего: иначе однажды кто-нибудь передаст сырое
// значение, и в базе появится двойник, которого потом не свести.
function normPhone(raw) {
  const d = String(raw == null ? "" : raw).replace(/\D/g, "");
  if (d.length === 11 && /^[78]/.test(d)) return "7" + d.slice(1);
  if (d.length === 10) return "7" + d;
  return null;
}

// Квартиры, чья фотография всё ещё лежит на Крыше. Их снимки догоняем отдельным
// проходом: качать 24 тысячи картинок во время обхода выдачи незачем, а CDN на
// параллельные запросы не жалуется — там нет ни капчи, ни ограничения темпа.
async function flatsNeedingPhoto(limit) {
  const pool = await getPool();
  const r = await pool.request().input("n", sql.Int, Number(limit) || 400).query(`
    SELECT TOP (@n) id, photo1 FROM dbo.krisha_flats
    WHERE photo1 IS NOT NULL AND photo1 NOT LIKE '%blob.core.windows.net%'
    ORDER BY id DESC`);
  return r.recordset;
}

// url = null означает «показать нечего»: снимок не скачался и адрес на Крыше
// мёртвый. Тогда поле именно обнуляем, а не оставляем как было, — иначе эта
// квартира будет попадать в очередь на перенос при каждом прогоне и вечно
// откусывать бюджет. Папка при этом сохраняется: по ней галерею всё равно
// можно собрать перебором.
async function setFlatPhoto(id, url, dir) {
  const pool = await getPool();
  await pool.request()
    .input("id", sql.BigInt, Number(id))
    .input("u", sql.NVarChar(300), url || null)
    .input("d", sql.NVarChar(120), dir || null)
    .query(`UPDATE dbo.krisha_flats
            SET photo1 = @u, photo_dir = COALESCE(@d, photo_dir)
            WHERE id = @id`);
}

async function photoStats() {
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN photo1 LIKE '%blob.core.windows.net%' THEN 1 ELSE 0 END) AS ours,
      SUM(CASE WHEN photo1 IS NULL THEN 1 ELSE 0 END) AS none,
      SUM(CASE WHEN photo_dir IS NOT NULL THEN 1 ELSE 0 END) AS with_dir
    FROM dbo.krisha_flats`);
  return r.recordset[0];
}

async function saveFlatPhones(flatId, phones, source) {
  const pool = await getPool();
  const seen = new Set();
  for (const raw of phones || []) {
    const digits = normPhone(raw);
    if (!digits || seen.has(digits)) continue;
    seen.add(digits);
    await pool.request()
      .input("id", sql.BigInt, Number(flatId))
      .input("p", sql.NVarChar(20), digits)
      .input("src", sql.NVarChar(20), source || "script")
      .query(`
        MERGE dbo.krisha_phones AS t
        USING (SELECT @id AS flat_id, @p AS phone) AS s
          ON t.flat_id = s.flat_id AND t.phone = s.phone
        WHEN NOT MATCHED THEN INSERT (flat_id, phone, source) VALUES (@id, @p, @src);`);
  }
}

async function flatPhones(flatId) {
  const pool = await getPool();
  const r = await pool.request().input("id", sql.BigInt, Number(flatId))
    .query("SELECT phone FROM dbo.krisha_phones WHERE flat_id = @id ORDER BY got_at");
  return r.recordset.map((x) => x.phone);
}

// Заменить номера квартиры целиком, а не добавить к ним. saveFlatPhones
// каждый раз ТОЛЬКО добавляет — это правильно для скрипта, который снимает
// номер со страницы и может перезапуститься на той же квартире, но не даёт
// способа поправить неверно записанный номер: он останется в базе рядом с
// исправленным. Здесь — для ручного редактирования, когда именно это и нужно.
async function replaceFlatPhones(flatId, phones, source) {
  const pool = await getPool();
  const seen = new Set();
  const clean = [];
  for (const raw of phones || []) {
    const d = normPhone(raw);
    if (d && !seen.has(d)) { seen.add(d); clean.push(d); }
  }
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await tx.request().input("id", sql.BigInt, Number(flatId))
      .query("DELETE FROM dbo.krisha_phones WHERE flat_id = @id");
    for (const p of clean) {
      await tx.request()
        .input("id", sql.BigInt, Number(flatId))
        .input("p", sql.NVarChar(20), p)
        .input("src", sql.NVarChar(20), source || "manual")
        .query("INSERT INTO dbo.krisha_phones (flat_id, phone, source) VALUES (@id, @p, @src)");
    }
    await tx.commit();
  } catch (e) { await tx.rollback(); throw e; }
  return clean;
}

// Что ещё без телефона: очередь для скрипта, который их собирает.
// total — сколько всего в очереди, а не в этой странице. Без него счётчик в
// userscript показывал бы размер запрошенной пачки (постоянные «осталось 30»
// при limit=30) вместо настоящего прогресса.
async function flatsWithoutPhone(limit) {
  const pool = await getPool();
  // Пять промахов подряд — предел: дальше объявление, скорее всего, снято
  // (юзерскрипт не находит на нём ни кнопки, ни капчи), но утверждать это
  // мы не можем, поэтому просто перестаём его предлагать — как и с card_tries,
  // без счётчика тот же мертвяк вечно занимал бы голову очереди.
  const alive = "ISNULL(f.phone_tries, 0) < 5";
  const r = await pool.request().input("n", sql.Int, Number(limit) || 30).query(`
    SELECT TOP (@n) f.id, f.title
    FROM dbo.krisha_flats f
    LEFT JOIN dbo.krisha_phones p ON p.flat_id = f.id
    WHERE p.flat_id IS NULL AND ${alive}
    ORDER BY f.first_seen DESC`);
  const t = await pool.request().query(`
    SELECT COUNT(*) AS n FROM dbo.krisha_flats f
    LEFT JOIN dbo.krisha_phones p ON p.flat_id = f.id
    WHERE p.flat_id IS NULL AND ${alive}`);
  return { rows: r.recordset, total: t.recordset[0].n };
}

// Юзерскрипт не смог получить номер на этой странице (кнопки нет, капчи нет,
// номер не появился) — считаем промах. Симметрично markCardMiss ниже по
// файлу, только сигнал приходит из браузера, а не с сервера.
async function markPhoneMiss(id) {
  const pool = await getPool();
  await pool.request().input("id", sql.BigInt, Number(id)).query(`
    UPDATE dbo.krisha_flats SET phone_tries = ISNULL(phone_tries, 0) + 1 WHERE id = @id`);
}

// Квартиры, у которых есть запись в базе, но нет снятой карточки: описание,
// характеристики и галерею им ещё не читали. Архивный обход страниц объявлений
// не открывает, поэтому дочитываем их отдельным неспешным проходом.
// Дерево «город — район — микрорайон» строится из самих данных, а не забивается
// списком: города и районы меняются, а выдумывать справочник, который разойдётся
// с базой, — худшее из решений.
async function places() {
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT city, district, mkr, COUNT(*) AS n
    FROM dbo.krisha_flats
    GROUP BY city, district, mkr`);
  const tree = {};
  for (const x of r.recordset) {
    const city = x.city || "?";
    const d = x.district || "без района";
    tree[city] = tree[city] || { n: 0, districts: {} };
    tree[city].n += x.n;
    tree[city].districts[d] = tree[city].districts[d] || { n: 0, mkrs: {} };
    tree[city].districts[d].n += x.n;
    if (x.mkr) tree[city].districts[d].mkrs[x.mkr] = x.n;
  }
  return tree;
}

// Что вообще встречается в базе и у скольких квартир поле известно. Нужно и
// для выпадающих списков, и чтобы человек видел охват: фильтр по году, который
// известен у трёх процентов, обманчив, и это должно быть написано прямо.
async function facets() {
  const pool = await getPool();
  const out = {};
  for (const col of ["house", "toilet", "cond", "balcony", "parking", "furnished"]) {
    const r = await pool.request().query(
      "SELECT " + col + " AS v, COUNT(*) AS n FROM dbo.krisha_flats" +
      " WHERE " + col + " IS NOT NULL GROUP BY " + col + " ORDER BY n DESC");
    out[col] = r.recordset.map((x) => ({ v: x.v, n: x.n }));
  }
  const k = await pool.request().query(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN build_year IS NOT NULL THEN 1 ELSE 0 END) AS build_year,
      SUM(CASE WHEN house IS NOT NULL THEN 1 ELSE 0 END) AS house,
      SUM(CASE WHEN toilet IS NOT NULL THEN 1 ELSE 0 END) AS toilet,
      SUM(CASE WHEN cond IS NOT NULL THEN 1 ELSE 0 END) AS cond,
      SUM(CASE WHEN floor IS NOT NULL THEN 1 ELSE 0 END) AS floor,
      SUM(CASE WHEN kitchen IS NOT NULL THEN 1 ELSE 0 END) AS kitchen,
      SUM(CASE WHEN posted_on IS NOT NULL THEN 1 ELSE 0 END) AS posted_on
    FROM dbo.krisha_flats`);
  out.known = k.recordset[0];
  const y = await pool.request().query(
    "SELECT MIN(build_year) AS lo, MAX(build_year) AS hi FROM dbo.krisha_flats WHERE build_year IS NOT NULL");
  out.years = y.recordset[0];
  const d = await pool.request().query(
    "SELECT MIN(posted_on) AS lo, MAX(posted_on) AS hi FROM dbo.krisha_flats WHERE posted_on IS NOT NULL");
  out.posted = d.recordset[0];
  return out;
}

// Заполнение микрорайона у того, что уже собрано: адрес есть, разбора не было.
async function backfillMkr(rows) {
  const pool = await getPool();
  let n = 0;
  for (const r of rows) {
    await pool.request()
      .input("id", sql.BigInt, Number(r.id))
      .input("m", sql.NVarChar(80), r.mkr)
      .query("UPDATE dbo.krisha_flats SET mkr = @m WHERE id = @id AND mkr IS NULL");
    n++;
  }
  return n;
}

// Заполнение места из заголовка у того, что уже собрано: заголовки в базе есть,
// разбора не было. Сеть не нужна.
async function flatsWithoutStreet(limit) {
  const pool = await getPool();
  const r = await pool.request().input("n", sql.Int, Number(limit) || 3000).query(`
    SELECT TOP (@n) id, title FROM dbo.krisha_flats
    WHERE street IS NULL AND title IS NOT NULL`);
  return r.recordset;
}

async function backfillStreet(rows) {
  const pool = await getPool();
  let n = 0;
  for (const r of rows) {
    await pool.request()
      .input("id", sql.BigInt, Number(r.id))
      .input("s", sql.NVarChar(160), r.street)
      .query("UPDATE dbo.krisha_flats SET street = @s WHERE id = @id AND street IS NULL");
    n++;
  }
  return n;
}

async function flatsWithoutMkr(limit) {
  const pool = await getPool();
  const r = await pool.request().input("n", sql.Int, Number(limit) || 2000).query(`
    SELECT TOP (@n) id, addr FROM dbo.krisha_flats
    WHERE mkr IS NULL AND addr LIKE N'%мкр%'`);
  return r.recordset;
}

// Что дочитать со страниц объявлений. Сначала те, у которых страницы не было
// вовсе, а когда они кончатся — прочитанные старым разбором, который не знал
// про JSON самой Крыши: у них нет ни координат, ни её слагов адреса.
//
// Признак перечитки — пустой advert_json, а не пустые координаты. Разница
// принципиальная: у объявления без карты координат не будет и после перечитки,
// и по «lat IS NULL» оно возвращалось бы в очередь вечно, вытесняя остальные.
// Сохранённый advert_json означает «эту страницу мы новым разбором уже видели»
// — независимо от того, что в ней нашлось, — поэтому очередь заканчивается.
async function flatsWithoutCard(limit) {
  const pool = await getPool();
  const n = Number(limit) || 200;
  // Восемь неудач подряд — предел: дальше объявление, скорее всего, снято, но
  // утверждать этого мы не можем, поэтому просто перестаём его пробовать.
  const alive = "ISNULL(f.card_tries, 0) < 8";
  const r = await pool.request().input("n", sql.Int, n).query(`
    SELECT TOP (@n) f.id, f.city, f.rooms, f.area, f.district, f.price, f.addr, 0 AS reread
    FROM dbo.krisha_flats f
    LEFT JOIN dbo.krisha_cards c ON c.flat_id = f.id
    WHERE c.flat_id IS NULL AND ${alive}
    ORDER BY ISNULL(f.card_tries, 0), f.id DESC`);
  const rows = r.recordset;
  const left = n - rows.length;
  if (left <= 0) return rows;
  const r2 = await pool.request().input("n", sql.Int, left).query(`
    SELECT TOP (@n) f.id, f.city, f.rooms, f.area, f.district, f.price, f.addr, 1 AS reread
    FROM dbo.krisha_flats f
    JOIN dbo.krisha_cards c ON c.flat_id = f.id
    WHERE c.advert_json IS NULL AND ${alive}
    ORDER BY ISNULL(f.card_tries, 0), f.id DESC`);
  return rows.concat(r2.recordset);
}

// Страница не отдалась — считаем попытку. Очередь сортируется по этому счёту,
// поэтому неудачник уходит в конец и вернётся, когда придержка снимется, а не
// на следующем же заходе.
async function markCardMiss(id) {
  const pool = await getPool();
  await pool.request().input("id", sql.BigInt, Number(id)).query(`
    UPDATE dbo.krisha_flats SET card_tries = ISNULL(card_tries, 0) + 1 WHERE id = @id`);
}

// Сколько ещё дочитывать: по обеим очередям сразу, чтобы видеть конец работы.
async function deepenLeft() {
  const pool = await getPool();
  // Считаем только то, что ещё имеет смысл читать: снятые объявления и те, что
  // не отдались пять раз, из остатка исключены — иначе число никогда не дойдёт
  // до нуля и перестанет что-либо значить.
  // Восемь неудач подряд — предел: дальше объявление, скорее всего, снято, но
  // утверждать этого мы не можем, поэтому просто перестаём его пробовать.
  const alive = "ISNULL(f.card_tries, 0) < 8";
  const r = await pool.request().query(`
    SELECT
      (SELECT COUNT(*) FROM dbo.krisha_flats f
        LEFT JOIN dbo.krisha_cards c ON c.flat_id = f.id
        WHERE c.flat_id IS NULL AND ${alive}) AS no_card,
      (SELECT COUNT(*) FROM dbo.krisha_flats f
        JOIN dbo.krisha_cards c ON c.flat_id = f.id
        WHERE c.advert_json IS NULL AND ${alive}) AS old_parse,
      (SELECT COUNT(*) FROM dbo.krisha_flats WHERE lat IS NOT NULL) AS with_geo,
      (SELECT COUNT(*) FROM dbo.krisha_flats WHERE ISNULL(card_tries, 0) >= 8) AS given_up,
      (SELECT COUNT(*) FROM dbo.krisha_flats) AS total`);
  return r.recordset[0];
}

async function saveCard(flatId, card) {
  const pool = await getPool();
  // Сырой объект от Крыши держим отдельной колонкой, а из разобранной карточки
  // убираем — иначе одно и то же лежало бы дважды.
  // Пустой объект, а не NULL, когда на странице JSON не нашлось: колонка
  // служит отметкой «эту страницу новый разбор уже видел», и без неё
  // объявление возвращалось бы в очередь на перечитку бесконечно.
  const raw = card && card.advertRaw ? JSON.stringify(card.advertRaw) : "{}";
  const parsed = Object.assign({}, card);
  delete parsed.advertRaw;
  await pool.request()
    .input("id", sql.BigInt, Number(flatId))
    .input("j", sql.NVarChar(sql.MAX), JSON.stringify(parsed))
    .input("raw", sql.NVarChar(sql.MAX), raw)
    .query(`
      MERGE dbo.krisha_cards AS t
      USING (SELECT @id AS flat_id) AS s ON t.flat_id = s.flat_id
      WHEN MATCHED THEN UPDATE SET card_json = @j,
        advert_json = COALESCE(@raw, t.advert_json), taken_at = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN INSERT (flat_id, card_json, advert_json)
        VALUES (@id, @j, @raw);`);
}

async function card(flatId) {
  const pool = await getPool();
  const r = await pool.request().input("id", sql.BigInt, Number(flatId))
    .query("SELECT card_json FROM dbo.krisha_cards WHERE flat_id = @id");
  if (!r.recordset.length) return null;
  try { return JSON.parse(r.recordset[0].card_json); } catch { return null; }
}

// Все фото кандидата, если карточку уже сняли (deepen); иначе — только
// photo1, который приходит прямо со страницы поиска.
async function candidatePhotoUrls(flatId, photo1) {
  try {
    const c = await card(flatId);
    if (c && Array.isArray(c.photos) && c.photos.length) {
      const urls = c.photos.map((p) => p.big).filter(Boolean);
      if (urls.length) return urls;
    }
  } catch { /* обойдёмся первой фотографией */ }
  return photo1 ? [photo1] : [];
}

// --- Крыша: поиск ----------------------------------------------------------

// Жёсткое условие одно — площадь: она приезжает из оригинала и агент её не
// трогает. Комнаты и этаж отсекают, если известны; район и год только
// добавляют уверенности, потому что агент иногда пишет свой район.
async function findFlats(q, limit) {
  const pool = await getPool();
  const area = Number(String(q.area || "").replace(",", "."));
  // Без площади ищем по тому, что назвали: район, комнаты, вилка цены. Это уже
  // не «узнать квартиру», а «посмотреть, что подходит», поэтому сортировка по
  // свежести, а не по совпадению.
  if (!area) {
    const any = q.district || q.rooms || q.priceFrom || q.priceTo || q.mkr || q.city || q.addr ||
      q.yearFrom || q.yearTo || q.house || q.toilet || q.cond || q.notFirst || q.notLast ||
      q.postedFrom || q.postedTo || q.furnished;
    if (!any) return [];
    const r0 = await pool.request()
      .input("rooms", sql.Int, q.rooms ? Number(q.rooms) : null)
      .input("city", sql.NVarChar(40), q.city || null)
      .input("mkr", sql.NVarChar(80), q.mkr || null)
      .input("addr", sql.NVarChar(200), q.addr || null)
      .input("yf", sql.Int, q.yearFrom ? Number(q.yearFrom) : null)
      .input("yt", sql.Int, q.yearTo ? Number(q.yearTo) : null)
      .input("house", sql.NVarChar(60), q.house || null)
      .input("toilet", sql.NVarChar(40), q.toilet || null)
      .input("cond", sql.NVarChar(80), q.cond || null)
      .input("furn", sql.NVarChar(40), q.furnished || null)
      .input("nf", sql.Bit, q.notFirst ? 1 : 0)
      .input("nl", sql.Bit, q.notLast ? 1 : 0)
      .input("pf", sql.Date, q.postedFrom || null)
      .input("pt", sql.Date, q.postedTo || null)
      .input("district", sql.NVarChar(100), q.district || null)
      .input("floor", sql.Int, q.floor ? Number(q.floor) : null)
      .input("from", sql.BigInt, q.priceFrom ? Number(q.priceFrom) : null)
      .input("to", sql.BigInt, q.priceTo ? Number(q.priceTo) : null)
      .input("n", sql.Int, Number(limit) || 20)
      .query(`
        SELECT TOP (@n) f.*, 0 AS score
        FROM dbo.krisha_flats f
        WHERE (@rooms IS NULL OR f.rooms = @rooms)
          AND (@floor IS NULL OR f.floor = @floor)
          AND (@city IS NULL OR f.city = @city)
          AND (@mkr IS NULL OR f.mkr LIKE '%' + @mkr + '%')
          -- Улица с домом попадает то в адрес, то в заголовок, поэтому ищем в
          -- обоих: «Бурундайская 91» встречается только в заголовке.
          AND (@addr IS NULL OR f.addr LIKE '%' + @addr + '%'
               OR f.street LIKE '%' + @addr + '%' OR f.title LIKE '%' + @addr + '%')
          AND (@district IS NULL OR f.district LIKE '%' + @district + '%')
          AND (@from IS NULL OR f.price >= @from)
          AND (@to IS NULL OR f.price <= @to)
          AND (@yf IS NULL OR f.build_year >= @yf)
          AND (@yt IS NULL OR f.build_year <= @yt)
          AND (@house IS NULL OR f.house = @house)
          AND (@toilet IS NULL OR f.toilet = @toilet)
          AND (@cond IS NULL OR f.cond LIKE '%' + @cond + '%')
          AND (@furn IS NULL OR f.furnished = @furn)
          -- «не первый» и «не последний» — то, с чего начинают почти все:
          -- первый этаж и последний сбивают цену и отсеиваются первым делом.
          AND (@nf = 0 OR f.floor IS NULL OR f.floor > 1)
          AND (@nl = 0 OR f.floor IS NULL OR f.floors IS NULL OR f.floor < f.floors)
          AND (@pf IS NULL OR f.posted_on >= @pf)
          AND (@pt IS NULL OR f.posted_on <= @pt)
        ORDER BY f.posted_on DESC, f.id DESC`);
    return r0.recordset;
  }
  // Здесь мы не подбираем похожее, а узнаём ту же самую квартиру в чужом
  // объявлении. Порядок: город — обязателен всем; дом опознаём по ЖК или по
  // координатам — любой из двух совпал, достаточно (обе стороны заполняются
  // не полностью, поэтому берём то, что есть); дальше этаж, комнаты, санузел —
  // их сравниваем, только когда поле известно с обеих сторон, а не заполнено —
  // не исключаем из-за пустоты. Опознание дома (ЖК/координаты) — исключение:
  // оно обязательно, ни того ни другого нет — квартира не считается найденной,
  // иначе район и площадь сами по себе сходятся у десятков домов в городе.
  // ±5 м²: площадь иногда просто указывают неверно (не только опечатка в
  // десятых), поэтому допуск расширен с прежних 0.35–0.9.
  const tol = 5;
  const price = Number(q.price) || null;
  const r = await pool.request()
    .input("lo", sql.Decimal(7, 2), area - tol)
    .input("hi", sql.Decimal(7, 2), area + tol)
    .input("rooms", sql.Int, q.rooms ? Number(q.rooms) : null)
    .input("floor", sql.Int, q.floor ? Number(q.floor) : null)
    .input("floors", sql.Int, q.floors ? Number(q.floors) : null)
    .input("year", sql.Int, q.year ? Number(q.year) : null)
    .input("city", sql.NVarChar(40), q.city || null)
    .input("district", sql.NVarChar(100), q.district || null)
    .input("mkr", sql.NVarChar(80), q.mkr || null)
    .input("skey", sql.NVarChar(120), q.streetKey || null)
    .input("sslug", sql.NVarChar(120), q.streetSlug || null)
    .input("hnum", sql.NVarChar(40), q.houseNum || null)
    .input("lat", sql.Decimal(11, 7), q.lat == null ? null : Number(q.lat))
    .input("lon", sql.Decimal(11, 7), q.lon == null ? null : Number(q.lon))
    .input("kit", sql.Decimal(7, 2), q.kitchen == null ? null : Number(q.kitchen))
    .input("house", sql.NVarChar(60), q.house || null)
    .input("complex", sql.NVarChar(160), q.complex || null)
    .input("toilet", sql.NVarChar(40), q.toilet || null)
    .input("balcony", sql.NVarChar(60), q.balcony || null)
    .input("addr2", sql.NVarChar(200), q.addr || null)
    // Посредник ставит свою цену, но не втрое: вилка отсекает совпадения,
    // которые физически подошли, а по деньгам — другая квартира.
    .input("plo", sql.BigInt, price ? Math.round(price * 0.6) : null)
    .input("phi", sql.BigInt, price ? Math.round(price * 1.5) : null)
    .input("n", sql.Int, Number(limit) || 8)
    .query(`
      SELECT TOP (@n) f.*,
        3 + IIF(@rooms IS NOT NULL AND f.rooms = @rooms, 2, 0)
          + IIF(@skey IS NOT NULL AND f.street_key = @skey, 4, 0)
          + IIF(@sslug IS NOT NULL AND f.street_slug = @sslug, 4, 0)
          -- Улица и номер дома вместе — это уже адрес, а не район: столько же,
          -- сколько за совпадение по карте.
          + IIF(@hnum IS NOT NULL AND @sslug IS NOT NULL
               AND f.house_num = @hnum AND f.street_slug = @sslug, 6, 0)
          + IIF(@lat IS NOT NULL AND f.lat IS NOT NULL
               AND ABS(f.lat - @lat) < 0.0006 AND ABS(f.lon - @lon) < 0.0008, 6, 0)
          + IIF(@floor IS NOT NULL AND f.floor = @floor, 2, 0)
          + IIF(@floors IS NOT NULL AND f.floors = @floors, 1, 0)
          + IIF(@year IS NOT NULL AND f.build_year = @year, 1, 0)
          + IIF(@district IS NOT NULL AND f.district = @district, 1, 0)
          + IIF(@mkr IS NOT NULL AND f.mkr = @mkr, 2, 0)
          + IIF(@kit IS NOT NULL AND f.kitchen = @kit, 2, 0)
          + IIF(@house IS NOT NULL AND f.house = @house, 1, 0)
          + IIF(@complex IS NOT NULL AND f.complex = @complex, 1, 0)
          -- Вся затея ради прямого контакта хозяина, поэтому при равном
          -- совпадении выше встаёт тот, кого Крыша хозяином и считает, а
          -- платный значок «специалист» опускает.
          + IIF(f.user_type = 'owner', 2, 0)
          + IIF(f.is_pro = 1, -2, 0)
          + IIF(@addr2 IS NOT NULL AND (f.addr LIKE '%' + @addr2 + '%'
               OR f.street LIKE '%' + @addr2 + '%' OR f.title LIKE '%' + @addr2 + '%'), 2, 0) AS score
      FROM dbo.krisha_flats f
      WHERE f.area BETWEEN @lo AND @hi
        -- Застройщик, не хозяин: у ещё не сданного дома (user_type=complex)
        -- нет фото конкретной квартиры, только рендер планировки — он один
        -- на все квартиры этого типа в доме, и «совпадение» по фото ничего
        -- не доказывает. К тому же звонить там некому — не хозяину, а в
        -- отдел продаж застройщика, а бот обещает именно хозяина.
        AND (f.user_type IS NULL OR f.user_type <> 'complex')
        AND (@city IS NULL OR f.city = @city)
        AND (@rooms IS NULL OR f.rooms IS NULL OR f.rooms = @rooms)
        AND (@floor IS NULL OR f.floor IS NULL OR f.floor = @floor)
        AND (@floors IS NULL OR f.floors IS NULL OR f.floors = @floors)
        AND (@district IS NULL OR f.district IS NULL OR f.district = @district)
        -- Улица: у нас она с номером дома, на странице объявления — без него,
        -- поэтому сравниваем только название. Внутри района это сужает выбор
        -- до одного-двух домов и делает главную работу после площади.
        AND (@skey IS NULL OR f.street_key IS NULL OR f.street_key = @skey)
        -- Слаг улицы Крыша ставит сама, поэтому у двух объявлений одного дома
        -- он совпадает буква в букву — сверять нечего.
        AND (@sslug IS NULL OR f.street_slug IS NULL OR f.street_slug = @sslug)
        -- Номер дома сверяем только вместе с улицей: «дом 9» сам по себе есть
        -- на каждой улице города.
        AND (@hnum IS NULL OR f.house_num IS NULL OR @sslug IS NULL OR f.street_slug IS NULL
             OR f.street_slug <> @sslug OR f.house_num = @hnum)
        -- Координаты называют дом с точностью до метров. 0.0006° по широте —
        -- около 65 м, 0.0008° по долготе на нашей широте — около 65 м: это
        -- один дом с запасом на то, что геокодер ставит точку по-разному.
        AND (@lat IS NULL OR f.lat IS NULL
             OR (ABS(f.lat - @lat) < 0.0006 AND ABS(f.lon - @lon) < 0.0008))
        -- Дом должен быть подтверждён — ЖК или координаты, любой из двух:
        -- у присланной ссылки координаты есть почти всегда, а у нас в базе
        -- пока не у всех (43% и растёт по мере deepen), и у ЖК похожая
        -- картина (35%) — если требовать «строго один путь», запись,
        -- дочитанная только по координатам, не найдётся против запроса
        -- с указанным ЖК, хотя координаты её бы подтвердили. Улицу как
        -- самостоятельное подтверждение не берём: имя улицы называет улицу,
        -- а не дом, на ней таких домов может быть десяток. Если не известно
        -- ни ЖК, ни координаты — подтвердить дом нечем, квартира не считается
        -- найденной.
        AND (
          (@complex IS NOT NULL AND f.complex = @complex)
          OR (@lat IS NOT NULL AND f.lat IS NOT NULL
               AND ABS(f.lat - @lat) < 0.0006 AND ABS(f.lon - @lon) < 0.0008)
        )
        -- Год постройки на Крыше иногда расходится на год у одного и того же
        -- дома: сдача и заселение приходятся на разные годы, владельцы пишут
        -- по-разному. Терпим ±1, а не только точное совпадение.
        AND (@year IS NULL OR f.build_year IS NULL OR ABS(f.build_year - @year) <= 1)
        AND (@house IS NULL OR f.house IS NULL OR f.house = @house)
        AND (@toilet IS NULL OR f.toilet IS NULL OR f.toilet = @toilet)
        AND (@balcony IS NULL OR f.balcony IS NULL OR f.balcony = @balcony)
        -- Кухню каждая сторона округляет по-своему: «9» против «9.2».
        AND (@kit IS NULL OR f.kitchen IS NULL OR ABS(f.kitchen - @kit) <= 1)
        AND (@plo IS NULL OR f.price IS NULL OR f.price BETWEEN @plo AND @phi)
      ORDER BY score DESC, f.id DESC`);
  return r.recordset;
}

// Одна квартира по номеру. Нужна для случая, когда покупатель присылает ссылку,
// которая уже есть у нас: значит это объявление и так от хозяина, и искать
// похожие незачем — надо отдать контакты именно по нему.
async function flat(id) {
  const pool = await getPool();
  const r = await pool.request().input("id", sql.BigInt, Number(id))
    .query("SELECT * FROM dbo.krisha_flats WHERE id = @id");
  return r.recordset[0] || null;
}

async function krishaStats() {
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT
      (SELECT COUNT(*) FROM dbo.krisha_flats) AS flats,
      (SELECT COUNT(DISTINCT flat_id) FROM dbo.krisha_phones) AS with_phone,
      (SELECT COUNT(*) FROM dbo.krisha_cards) AS cards,
      (SELECT COUNT(*) FROM dbo.krisha_pending) AS pending,
      (SELECT MIN(posted_on) FROM dbo.krisha_flats) AS from_day,
      (SELECT MAX(posted_on) FROM dbo.krisha_flats) AS to_day`);
  const byCity = await pool.request().query(
    "SELECT city, COUNT(*) AS n FROM dbo.krisha_flats GROUP BY city ORDER BY n DESC");
  const s = r.recordset[0];
  s.cities = {};
  byCity.recordset.forEach((x) => { s.cities[x.city || "?"] = x.n; });
  return s;
}

// --- Крыша: очередь на досъёмку -------------------------------------------

async function markPending(ids, city) {
  const pool = await getPool();
  for (const id of ids || []) {
    await pool.request()
      .input("id", sql.BigInt, Number(id))
      .input("city", sql.NVarChar(40), city || null)
      .query(`
        MERGE dbo.krisha_pending AS t
        USING (SELECT @id AS flat_id) AS s ON t.flat_id = s.flat_id
        WHEN MATCHED THEN UPDATE SET tries = t.tries + 1, last_try = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT (flat_id, city) VALUES (@id, @city);`);
  }
  // Пять неудач подряд — объявление, скорее всего, снято, а не заблокировано.
  await pool.request().query("DELETE FROM dbo.krisha_pending WHERE tries > 5");
}

async function clearPending(ids) {
  if (!ids || !ids.length) return;
  const pool = await getPool();
  for (const id of ids) {
    await pool.request().input("id", sql.BigInt, Number(id))
      .query("DELETE FROM dbo.krisha_pending WHERE flat_id = @id");
  }
}

async function pendingFlats(city, limit) {
  const pool = await getPool();
  const r = await pool.request()
    .input("city", sql.NVarChar(40), city || null)
    .input("n", sql.Int, Number(limit) || 60)
    .query(`
      SELECT TOP (@n) p.flat_id
      FROM dbo.krisha_pending p
      LEFT JOIN dbo.krisha_flats f ON f.id = p.flat_id
      WHERE f.id IS NULL AND (@city IS NULL OR p.city IS NULL OR p.city = @city)
      ORDER BY p.tries, p.last_try`);
  return r.recordset.map((x) => String(x.flat_id));
}

// --- Пользователи бота и журнал обращений -----------------------------------

// Заводим человека при первом же сообщении и обновляем то, что Телеграм прислал
// сейчас. Возвращаем признак новизны — по нему бот здоровается, а сводка
// считает «новых за сегодня».
async function upsertUser(from, chatId) {
  if (!from || !from.id) return { isNew: false };
  const pool = await getPool();
  const r = await pool.request()
    .input("id", sql.BigInt, Number(from.id))
    .input("chat", sql.BigInt, chatId == null ? null : Number(chatId))
    .input("username", sql.NVarChar(64), from.username || null)
    .input("first", sql.NVarChar(128), from.first_name || null)
    .input("last", sql.NVarChar(128), from.last_name || null)
    .input("lang", sql.NVarChar(16), from.language_code || null)
    .input("prem", sql.Bit, from.is_premium == null ? null : (from.is_premium ? 1 : 0))
    .input("bot", sql.Bit, from.is_bot == null ? null : (from.is_bot ? 1 : 0))
    .input("raw", sql.NVarChar(sql.MAX), JSON.stringify(from))
    .query(`
      MERGE dbo.users AS t
      USING (SELECT @id AS id) AS s ON t.id = s.id
      WHEN MATCHED THEN UPDATE SET
        chat_id = ISNULL(@chat, t.chat_id), username = @username,
        first_name = @first, last_name = @last, lang = ISNULL(@lang, t.lang),
        is_premium = @prem, is_bot = ISNULL(@bot, t.is_bot),
        last_seen_at = SYSUTCDATETIME(), raw = @raw
      WHEN NOT MATCHED THEN INSERT (id, chat_id, username, first_name, last_name, lang, is_premium, is_bot, raw)
        VALUES (@id, @chat, @username, @first, @last, @lang, @prem, @bot, @raw)
      OUTPUT $action AS act;`);
  const act = r.recordset && r.recordset[0] ? r.recordset[0].act : null;
  return { isNew: act === "INSERT" };
}

async function logBotRequest(x) {
  const pool = await getPool();
  const col = x.kind === "contact" ? "contacts" : "searches";
  await pool.request()
    .input("user", sql.BigInt, x.userId == null ? null : Number(x.userId))
    .input("kind", sql.NVarChar(16), x.kind || "search")
    .input("kid", sql.BigInt, x.krishaId == null ? null : Number(x.krishaId))
    .input("fid", sql.BigInt, x.flatId == null ? null : Number(x.flatId))
    .input("found", sql.Bit, x.found == null ? null : (x.found ? 1 : 0))
    .input("matches", sql.Int, x.matches == null ? null : Number(x.matches))
    .input("note", sql.NVarChar(200), x.note ? String(x.note).slice(0, 200) : null)
    .query(`
      INSERT INTO dbo.bot_requests (user_id, kind, krisha_id, flat_id, found, matches, note)
      VALUES (@user, @kind, @kid, @fid, @found, @matches, @note);
      UPDATE dbo.users SET ${col} = ${col} + 1 WHERE id = @user;`);
}

// Сводка для панели. Сутки считаем по Алматы (UTC+5) — иначе «сегодня» на
// панели меняется в пять утра и дневные числа не сходятся с ощущением дня.
const ALM = "DATEADD(hour, 5, ";
async function botStats(days) {
  const pool = await getPool();
  const n = Math.min(Math.max(Number(days) || 14, 2), 90);
  const today = `CAST(${ALM}at) AS date) = CAST(${ALM}SYSUTCDATETIME()) AS date)`;
  const r = await pool.request().input("n", sql.Int, n).query(`
    SELECT
      (SELECT COUNT(*) FROM dbo.bot_requests WHERE kind = 'search' AND ${today}) AS searches_today,
      (SELECT COUNT(*) FROM dbo.bot_requests WHERE kind = 'search' AND found = 1 AND ${today}) AS found_today,
      (SELECT COUNT(*) FROM dbo.bot_requests WHERE kind = 'contact' AND ${today}) AS contacts_today,
      (SELECT COUNT(*) FROM dbo.bot_requests WHERE kind = 'search') AS searches_all,
      (SELECT COUNT(*) FROM dbo.bot_requests WHERE kind = 'search' AND found = 1) AS found_all,
      (SELECT COUNT(*) FROM dbo.bot_requests WHERE kind = 'contact') AS contacts_all,
      (SELECT COUNT(*) FROM dbo.users) AS users_all,
      (SELECT COUNT(*) FROM dbo.users
        WHERE CAST(${ALM}joined_at) AS date) = CAST(${ALM}SYSUTCDATETIME()) AS date)) AS users_today,
      (SELECT COUNT(*) FROM dbo.users
        WHERE last_seen_at > DATEADD(day, -7, SYSUTCDATETIME())) AS users_week`);

  const byDay = await pool.request().input("n", sql.Int, n).query(`
    SELECT CAST(${ALM}at) AS date) AS day,
      SUM(IIF(kind = 'search', 1, 0)) AS searches,
      SUM(IIF(kind = 'search' AND found = 1, 1, 0)) AS found,
      SUM(IIF(kind = 'contact', 1, 0)) AS contacts
    FROM dbo.bot_requests
    WHERE at > DATEADD(day, -@n, SYSUTCDATETIME())
    GROUP BY CAST(${ALM}at) AS date)
    ORDER BY day DESC`);

  const usersByDay = await pool.request().input("n", sql.Int, n).query(`
    SELECT CAST(${ALM}joined_at) AS date) AS day, COUNT(*) AS n
    FROM dbo.users
    WHERE joined_at > DATEADD(day, -@n, SYSUTCDATETIME())
    GROUP BY CAST(${ALM}joined_at) AS date)
    ORDER BY day DESC`);

  const recent = await pool.request().query(`
    SELECT TOP (40) r.at, r.kind, r.krisha_id, r.flat_id, r.found, r.matches, r.note,
      u.id AS user_id, u.username, u.first_name, u.last_name
    FROM dbo.bot_requests r
    LEFT JOIN dbo.users u ON u.id = r.user_id
    ORDER BY r.at DESC`);

  const people = await pool.request().query(`
    SELECT TOP (20) id, username, first_name, last_name, joined_at, last_seen_at, searches, contacts
    FROM dbo.users ORDER BY last_seen_at DESC`);

  const s = r.recordset[0];
  s.find_rate_today = s.searches_today ? Math.round((100 * s.found_today) / s.searches_today) : null;
  s.find_rate = s.searches_all ? Math.round((100 * s.found_all) / s.searches_all) : null;
  s.days = byDay.recordset;
  s.new_users = usersByDay.recordset;
  s.recent = recent.recordset;
  s.people = people.recordset;
  return s;
}

// --- Крыша: полный поток недвижимости (id-walking) -------------------------

let objectsReady = false;
// После сбоя миграции — пауза, а не немедленный повтор: иначе тяжёлый
// CREATE INDEX, оборвавшийся по таймауту, запускается снова каждым вызовом.
const DDL_RETRY_MS = 10 * 60 * 1000;
let objectsReadyPromise = null, objectsFailedAt = 0;
async function ensureObjects() {
  if (objectsReady) return;
  if (objectsFailedAt && Date.now() - objectsFailedAt < DDL_RETRY_MS) throw new Error("миграция схемы недавно сорвалась — пауза");
  if (!objectsReadyPromise) {
    objectsReadyPromise = (async () => {
      const p = await ddlPool();
      await p.request().batch(SCHEMA_OBJECTS);
      await p.request().batch(SCHEMA_MATCHLOG);
      objectsReady = true;
    })().catch((e) => { objectsReadyPromise = null; objectsFailedAt = Date.now(); throw e; });
  }
  await objectsReadyPromise;
}

// Ссылки на фото объекта — из сохранённого window.data (advert.photos).
// Отдаём размер 560x350 (полноразмерные -full.jpg тяжелее для Gemini).
async function objectPhotos(id) {
  const pool = await getPool();
  const r = await pool.request().input("id", sql.BigInt, Number(id))
    .query("SELECT data_gz FROM dbo.krisha_objects WHERE id = @id");
  if (!r.recordset.length || !r.recordset[0].data_gz) return [];
  try {
    const j = JSON.parse(require("zlib").gunzipSync(r.recordset[0].data_gz).toString("utf8"));
    const photos = (j.advert && j.advert.photos) || [];
    return photos.map((p) => String(p.src || "").replace(/-full\.jpg$/, "-560x350.jpg")).filter(Boolean);
  } catch { return []; }
}

// --- Крыша: обход по списку карты (эксперимент) ----------------------------
// krisha_list — текущее состояние каждого объявления, как его видит список
// карты; krisha_list_events — журнал: появилось, сменило цену, ушло в архив,
// вернулось. По журналу видна история объявления с момента, как мы его
// впервые встретили.
const SCHEMA_LIST = `
IF OBJECT_ID('dbo.krisha_list', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.krisha_list (
    id         BIGINT        NOT NULL PRIMARY KEY,
    deal       NVARCHAR(10)  NULL,
    prop       NVARCHAR(20)  NULL,
    user_type  NVARCHAR(20)  NULL,
    city       NVARCHAR(40)  NULL,
    price      BIGINT        NULL,
    rooms      INT           NULL,
    area       DECIMAL(9,2)  NULL,
    floor      INT           NULL,
    floors     INT           NULL,
    complex_id BIGINT        NULL,
    lat        DECIMAL(11,7) NULL,
    lon        DECIMAL(11,7) NULL,
    title      NVARCHAR(300) NULL,
    addr       NVARCHAR(300) NULL,
    owner_name NVARCHAR(120) NULL,
    photos     INT           NULL,
    photo1     NVARCHAR(300) NULL,
    storage    NVARCHAR(20)  NULL,
    first_seen DATETIME2(0)  NOT NULL CONSTRAINT DF_klist_first DEFAULT SYSUTCDATETIME(),
    last_seen  DATETIME2(0)  NOT NULL CONSTRAINT DF_klist_last  DEFAULT SYSUTCDATETIME(),
    seen_count INT           NOT NULL CONSTRAINT DF_klist_seen  DEFAULT 1,
    sweep_no   INT           NULL
  );
  CREATE INDEX IX_klist_first ON dbo.krisha_list (first_seen DESC);
  CREATE INDEX IX_klist_cat ON dbo.krisha_list (deal, prop, city, user_type);
END
-- bumped_on — дата последнего поднятия с карточки; смена даты — событие bump.
IF COL_LENGTH('dbo.krisha_list', 'bumped_on') IS NULL ALTER TABLE dbo.krisha_list ADD bumped_on DATE NULL;
-- photos_json — все ссылки на фото JSON-массивом (полноразмерные -full.jpg).
IF COL_LENGTH('dbo.krisha_list', 'photos_json') IS NULL ALTER TABLE dbo.krisha_list ADD photos_json NVARCHAR(MAX) NULL;
-- photos_c — то же компактно: «папка|номера» (см. packPhotos). photos_json
-- у старых строк переносится сюда и обнуляется — он и забил квоту базы.
-- Колонку не расширяем: ALTER COLUMN на 200 тысячах строк переписывает
-- таблицу и на 10 DTU не укладывается ни в какой таймаут. packPhotos сам
-- укладывает значение в 2000 символов.
IF COL_LENGTH('dbo.krisha_list', 'photos_c') IS NULL ALTER TABLE dbo.krisha_list ADD photos_c VARCHAR(2000) NULL;
-- Телефоны хозяев — те же колонки и та же логика промахов, что у krisha_objects:
-- очередь плагина теперь идёт по списку, он видит хозяев раньше и шире.
IF COL_LENGTH('dbo.krisha_list', 'phones')        IS NULL ALTER TABLE dbo.krisha_list ADD phones NVARCHAR(300) NULL;
IF COL_LENGTH('dbo.krisha_list', 'phones_at')     IS NULL ALTER TABLE dbo.krisha_list ADD phones_at DATETIME2(0) NULL;
IF COL_LENGTH('dbo.krisha_list', 'phone_tries')   IS NULL ALTER TABLE dbo.krisha_list ADD phone_tries SMALLINT NULL;
IF COL_LENGTH('dbo.krisha_list', 'phone_state')   IS NULL ALTER TABLE dbo.krisha_list ADD phone_state NVARCHAR(20) NULL;
IF COL_LENGTH('dbo.krisha_list', 'phone_next_at') IS NULL ALTER TABLE dbo.krisha_list ADD phone_next_at DATETIME2(0) NULL;
-- Район по координатам (scripts/districts.js): almaty-bostandykskij, almaty-out — пригород.
IF COL_LENGTH('dbo.krisha_list', 'district')      IS NULL ALTER TABLE dbo.krisha_list ADD district NVARCHAR(40) NULL;
-- Поиск хозяина для агентского: когда искали, сколько нашли, лучший.
IF COL_LENGTH('dbo.krisha_list', 'searched_at')   IS NULL ALTER TABLE dbo.krisha_list ADD searched_at DATETIME2(0) NULL;
IF COL_LENGTH('dbo.krisha_list', 'match_count')   IS NULL ALTER TABLE dbo.krisha_list ADD match_count INT NULL;
IF COL_LENGTH('dbo.krisha_list', 'match_top')     IS NULL ALTER TABLE dbo.krisha_list ADD match_top BIGINT NULL;
-- Год постройки (в списке Крыши его нет): из ЖК (year_src 'cx') или соседнего
-- объявления в том же доме ('nb', ≈). year_at — когда проверяли (см. build-year.js).
IF COL_LENGTH('dbo.krisha_list', 'build_year')    IS NULL ALTER TABLE dbo.krisha_list ADD build_year SMALLINT NULL, year_src VARCHAR(2) NULL, year_at DATETIME2(0) NULL;
-- EXEC: индексы на колонки, добавленные ALTER'ом в этом же батче.
-- IX_klist_nophone2 здесь больше не создаётся: его сменил nophone3, а создание
-- с удалением ниже шло на каждом старте — полное чтение таблицы с блокировкой
-- записи (на S0 01.11.2026 — минуты 100% диска).
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_nophone' AND object_id = OBJECT_ID('dbo.krisha_list'))
  DROP INDEX IX_klist_nophone ON dbo.krisha_list;
-- Очередь фильтруется ещё и по городу: город в покрытие, чтобы подсчёт
-- очереди не ходил в таблицу за каждой строкой. Новый индекс сначала, старый потом.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_nophone3' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC('CREATE INDEX IX_klist_nophone3 ON dbo.krisha_list (first_seen DESC)
        INCLUDE (storage, deal, prop, city, phone_tries, phone_state, phone_next_at)
        WHERE phones IS NULL AND user_type = ''owner''');
-- Выдача заданий телефонам по городу и типу (24.10.2026): с city/deal/prop
-- впереди и phone_lease_until в индексе — 45 чтений вместо ~2 000 (без него
-- на каждую строку шёл поиск в таблице; запрос идёт ~20 раз в минуту).
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_nophone4' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC('CREATE INDEX IX_klist_nophone4 ON dbo.krisha_list (city, deal, prop, first_seen DESC)
        INCLUDE (storage, phone_tries, phone_state, phone_next_at, phone_lease_until)
        WHERE phones IS NULL AND user_type = ''owner''');
-- Ступень «остальные города» (без города, 31.10.2026): шла по IX_klist_nophone3
-- без phone_lease_until и за каждой строкой ходила в таблицу — до 2 000 чтений
-- на выдачу, ~1 000 выдач в час, когда свои города пусты.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_nophone5' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC('CREATE INDEX IX_klist_nophone5 ON dbo.krisha_list (deal, prop, first_seen DESC)
        INCLUDE (storage, city, phone_tries, phone_state, phone_next_at, phone_lease_until)
        WHERE phones IS NULL AND user_type = ''owner'' WITH (ONLINE = ON)');
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_nophone3' AND object_id = OBJECT_ID('dbo.krisha_list'))
   AND EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_nophone2' AND object_id = OBJECT_ID('dbo.krisha_list'))
  DROP INDEX IX_klist_nophone2 ON dbo.krisha_list;
-- Счётчики «сколько уже с номером» и «промахи» считаются на каждый запрос:
-- индексы только по этим строкам (сотни и тысячи, не вся таблица).
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_withphone' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC('CREATE INDEX IX_klist_withphone ON dbo.krisha_list (phones_at)
        INCLUDE (user_type, storage, deal, prop, city)
        WHERE phones IS NOT NULL');
-- Номера по значению (31.10.2026): «сколько объявлений с тем же первым номером»
-- (LIKE 'номер%') и выгрузки всех номеров читали всю таблицу — 1,5 ГБ на
-- вызов. Этот индекс — около 120 тысяч строк с номером.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_phones' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC('CREATE INDEX IX_klist_phones ON dbo.krisha_list (phones) INCLUDE (user_type, storage)
        WHERE phones IS NOT NULL WITH (ONLINE = ON)');
-- Ни одного чтения за 5 суток, а обход списка обновляет их на каждой странице.
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_cat' AND object_id = OBJECT_ID('dbo.krisha_list'))
  DROP INDEX IX_klist_cat ON dbo.krisha_list;
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_first' AND object_id = OBJECT_ID('dbo.krisha_list'))
  DROP INDEX IX_klist_first ON dbo.krisha_list;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_phonemiss' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC('CREATE INDEX IX_klist_phonemiss ON dbo.krisha_list (phone_state)
        WHERE phones IS NULL AND phone_state IS NOT NULL');
-- Аренда объекта очередью: выданное плагину объявление помечается «в работе
-- до …», и другие вкладки его не получают. Снимается при сохранении номера
-- и промахе; брошенная вкладка — истекает сама.
IF COL_LENGTH('dbo.krisha_list', 'phone_lease_until') IS NULL ALTER TABLE dbo.krisha_list ADD phone_lease_until DATETIME2(0) NULL;
-- Лиды: совпадения по хозяину (страница лидов считает агентские копии на
-- каждого кандидата; без индекса — скан таблицы совпадений на каждую строку)
-- и хозяева с номером по дате.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klm_owner' AND object_id = OBJECT_ID('dbo.krisha_list_matches'))
  CREATE INDEX IX_klm_owner ON dbo.krisha_list_matches (owner_id) INCLUDE (photo_match);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_leads' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC('CREATE INDEX IX_klist_leads ON dbo.krisha_list (first_seen DESC)
        INCLUDE (deal, prop, city, rooms, price, storage)
        WHERE user_type = ''owner'' AND phones IS NOT NULL');
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_lease' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC('CREATE INDEX IX_klist_lease ON dbo.krisha_list (phone_lease_until)
        WHERE phone_lease_until IS NOT NULL');
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_tosearch2' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC('CREATE INDEX IX_klist_tosearch2 ON dbo.krisha_list (first_seen DESC)
        INCLUDE (user_type, area, complex_id, lat)
        WHERE searched_at IS NULL');
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_tosearch' AND object_id = OBJECT_ID('dbo.krisha_list'))
  DROP INDEX IX_klist_tosearch ON dbo.krisha_list;
-- Перепроверка: агентские без находок, по давности проверки.
-- storage ушёл из INCLUDE в фильтр (02.11.2026). В research архивные оставались
-- навсегда: перепроверка берёт только live, значит архивным searched_at больше
-- никто не двигает — и они копились в самом начале индекса, отсортированного по
-- searched_at ASC. Скан каждые 3 часа перешагивал это кладбище с начала, оно
-- только росло, и запрос перестал укладываться в 15 секунд. Сам упавший проход
-- при этом не перештамповывал ни одной строки, так что назад он бы не вернулся:
-- matchlist падал на каждом запуске. С фильтром по storage строка уходит из
-- индекса сама, как только объявление архивируют, и начало индекса не зарастает.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_research2' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC('CREATE INDEX IX_klist_research2 ON dbo.krisha_list (searched_at)
        INCLUDE (user_type, area, complex_id, lat)
        WHERE match_count = 0 AND storage = ''live'' WITH (ONLINE = ON)');
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_research' AND object_id = OBJECT_ID('dbo.krisha_list'))
  DROP INDEX IX_klist_research ON dbo.krisha_list;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_owner_geo' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC('CREATE INDEX IX_klist_owner_geo ON dbo.krisha_list (lat, lon) INCLUDE (deal, prop, area, rooms, floor, floors) WHERE user_type = ''owner''');
-- Год постройки (build-year.js, раз в 2 ч) без индекса читал всю таблицу —
-- на S0 (01.11.2026) час 100% чтения диска. Только хозяйские живые квартиры без года.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_yeartodo' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC(N'CREATE INDEX IX_klist_yeartodo ON dbo.krisha_list (id DESC) INCLUDE (lat, lon, complex_id, year_at)
        WHERE user_type = ''owner'' AND prop = ''flat'' AND storage = ''live'' AND build_year IS NULL WITH (ONLINE = ON)');
-- Поиск портала ипотеки (/ipoteka): живые объявления хозяев о продаже квартир.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_portal' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC('CREATE INDEX IX_klist_portal ON dbo.krisha_list (city, first_seen DESC) INCLUDE (rooms, price, area, complex_id)
        WHERE user_type = ''owner'' AND deal = ''sale'' AND prop = ''flat'' AND storage = ''live''');
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_owner_cx' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC('CREATE INDEX IX_klist_owner_cx ON dbo.krisha_list (complex_id) INCLUDE (deal, prop, area, rooms, floor, floors) WHERE user_type = ''owner'' AND complex_id IS NOT NULL');
-- Журнал находок по списку: агентское -> кандидат-хозяин, баллы, фото, архив.
IF OBJECT_ID('dbo.krisha_list_matches', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.krisha_list_matches (
    id          BIGINT IDENTITY(1,1) PRIMARY KEY,
    agent_id    BIGINT        NOT NULL,
    owner_id    BIGINT        NOT NULL,
    param_score INT           NULL,
    photo_match BIT           NULL,
    photo_conf  FLOAT         NULL,
    photo_why   NVARCHAR(400) NULL,
    archived_at DATETIME2(0)  NULL,    -- когда хозяин снял объявление (если снял)
    found_at    DATETIME2(0)  NOT NULL CONSTRAINT DF_klm_found DEFAULT SYSUTCDATETIME(),
    human_ok    BIT           NULL
  );
  CREATE INDEX IX_klm_found ON dbo.krisha_list_matches (found_at DESC);
  CREATE INDEX IX_klm_agent ON dbo.krisha_list_matches (agent_id);
END
IF OBJECT_ID('dbo.krisha_list_events', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.krisha_list_events (
    ev_id     BIGINT IDENTITY(1,1) PRIMARY KEY,
    id        BIGINT        NOT NULL,
    at        DATETIME2(0)  NOT NULL CONSTRAINT DF_klev_at DEFAULT SYSUTCDATETIME(),
    kind      NVARCHAR(16)  NOT NULL,   -- new | price | archived | back | bump
    old_price BIGINT        NULL,
    new_price BIGINT        NULL,
    sweep_no  INT           NULL
  );
  CREATE INDEX IX_klev_id ON dbo.krisha_list_events (id, at);
  CREATE INDEX IX_klev_at ON dbo.krisha_list_events (at DESC);
END
-- Лиды хозяев (leadsList) на каждое объявление смотрят поднятия, цены, возвраты
-- и архив за период: без вида события в индексе запрос за неделю-месяц не
-- укладывался в 15 секунд (3,4 млн событий, 12.10.2026).
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klev_id_kind' AND object_id = OBJECT_ID('dbo.krisha_list_events'))
  CREATE INDEX IX_klev_id_kind ON dbo.krisha_list_events (id, kind, at) INCLUDE (old_price, new_price) WITH (ONLINE = ON);
-- Последние события объявления — прямо в строке krisha_list (ev_*): список лидов
-- фильтрует и сортирует по ним, а не пересчитывает 4 млн событий на каждый запрос
-- (было 20–40 с). Держит их в актуальном виде триггер на вставку события;
-- старые строки заполнены разово (listEvDenormBackfill).
IF COL_LENGTH('dbo.krisha_list', 'ev_bump_at') IS NULL
  ALTER TABLE dbo.krisha_list ADD ev_bump_at DATETIME2(0) NULL, ev_price_at DATETIME2(0) NULL, ev_old_price BIGINT NULL, ev_new_price BIGINT NULL,
    ev_back_at DATETIME2(0) NULL, ev_arch_at DATETIME2(0) NULL, backs_all INT NULL;
-- Индекс под список лидов: город/сделка/тип/хозяин и всё, по чему фильтруем и
-- сортируем, — без чтения всей таблицы (было 180 тыс. страниц на запрос).
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_klist_leads3' AND object_id = OBJECT_ID('dbo.krisha_list'))
  EXEC(N'CREATE INDEX IX_klist_leads3 ON dbo.krisha_list (city, deal, prop, user_type) INCLUDE (storage, first_seen, bumped_on, price, rooms, area, floor, floors, district, build_year, year_src, ev_bump_at, ev_price_at, ev_old_price, ev_new_price, ev_back_at, ev_arch_at, backs_all) WITH (ONLINE = ON)');
IF OBJECT_ID('dbo.trg_klev_denorm', 'TR') IS NULL EXEC(N'
CREATE TRIGGER dbo.trg_klev_denorm ON dbo.krisha_list_events AFTER INSERT AS
BEGIN
  SET NOCOUNT ON;
  UPDATE l SET
    ev_bump_at  = CASE WHEN a.bump_at IS NOT NULL AND (l.ev_bump_at IS NULL OR a.bump_at > l.ev_bump_at) THEN a.bump_at ELSE l.ev_bump_at END,
    ev_back_at  = CASE WHEN a.back_at IS NOT NULL AND (l.ev_back_at IS NULL OR a.back_at > l.ev_back_at) THEN a.back_at ELSE l.ev_back_at END,
    ev_arch_at  = CASE WHEN a.arch_at IS NOT NULL AND (l.ev_arch_at IS NULL OR a.arch_at > l.ev_arch_at) THEN a.arch_at ELSE l.ev_arch_at END,
    backs_all   = ISNULL(l.backs_all, 0) + a.backs,
    ev_old_price = CASE WHEN p.at IS NOT NULL AND (l.ev_price_at IS NULL OR p.at >= l.ev_price_at) THEN p.old_price ELSE l.ev_old_price END,
    ev_new_price = CASE WHEN p.at IS NOT NULL AND (l.ev_price_at IS NULL OR p.at >= l.ev_price_at) THEN p.new_price ELSE l.ev_new_price END,
    ev_price_at = CASE WHEN p.at IS NOT NULL AND (l.ev_price_at IS NULL OR p.at >= l.ev_price_at) THEN p.at ELSE l.ev_price_at END
  FROM dbo.krisha_list l
  JOIN (SELECT id,
          MAX(CASE WHEN kind = ''bump'' THEN at END) AS bump_at, MAX(CASE WHEN kind = ''back'' THEN at END) AS back_at,
          MAX(CASE WHEN kind = ''archived'' THEN at END) AS arch_at, SUM(CASE WHEN kind = ''back'' THEN 1 ELSE 0 END) AS backs
        FROM inserted GROUP BY id) a ON a.id = l.id
  OUTER APPLY (SELECT TOP (1) i.at, i.old_price, i.new_price FROM inserted i WHERE i.id = l.id AND i.kind = ''price'' ORDER BY i.at DESC, i.ev_id DESC) p;
END');
-- Риэлторы с ограниченным доступом к лидам: своя ссылка (token), города,
-- сделки и типы объектов, дневной лимит открытых номеров.
IF OBJECT_ID('dbo.portal_users', 'U') IS NULL
  CREATE TABLE dbo.portal_users (
    id          INT IDENTITY(1,1) PRIMARY KEY,
    name        NVARCHAR(80)  NOT NULL,
    token       NVARCHAR(64)  NOT NULL UNIQUE,
    cities      NVARCHAR(200) NOT NULL,          -- almaty,astana
    deals       NVARCHAR(40)  NOT NULL DEFAULT 'sale,rent',
    props       NVARCHAR(80)  NOT NULL DEFAULT 'flat,house,commercial,land',
    phone_limit INT           NOT NULL DEFAULT 40, -- открытых номеров в сутки
    active      BIT           NOT NULL DEFAULT 1,
    created_at  DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    last_seen   DATETIME2(0)  NULL,
    last_ip     NVARCHAR(60)  NULL
  );
-- Районы доступа риэлтора: пусто — весь город; иначе только эти районы в своих городах.
IF COL_LENGTH('dbo.portal_users', 'districts') IS NULL ALTER TABLE dbo.portal_users ADD districts NVARCHAR(800) NULL;
-- Доля потока в своих районах: part_n — на сколько частей делим, part_k — какая часть (0…N-1).
IF COL_LENGTH('dbo.portal_users', 'part_n') IS NULL ALTER TABLE dbo.portal_users ADD part_n TINYINT NULL, part_k TINYINT NULL;
-- Журнал действий риэлторов: открыл страницу, список, номер, статус.
IF OBJECT_ID('dbo.portal_audit', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.portal_audit (
    id         BIGINT IDENTITY(1,1) PRIMARY KEY,
    at         DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    user_id    INT           NOT NULL,
    ip         NVARCHAR(60)  NULL,
    ua         NVARCHAR(200) NULL,
    action     NVARCHAR(20)  NOT NULL,          -- open | list | reveal | status | history | denied | limit
    listing_id BIGINT        NULL,
    info       NVARCHAR(400) NULL
  );
  CREATE INDEX IX_paudit_user ON dbo.portal_audit (user_id, at DESC);
END
-- Номера агентов под видом хозяев: один номер у многих объявлений «от хозяина»,
-- набравшихся постепенно (за недели). Такие объявления хозяйскими не считаем —
-- ни в поиске хозяина, ни в боте. Тип объявления менять бесполезно: обход
-- Крыши перезаписывает его обратно, поэтому — отдельный список номеров.
IF OBJECT_ID('dbo.agent_phones', 'U') IS NULL
  CREATE TABLE dbo.agent_phones (
    phone     NVARCHAR(40) NOT NULL PRIMARY KEY,
    n         INT          NULL,
    reason    NVARCHAR(60) NULL,
    marked_at DATETIME2(0) NOT NULL DEFAULT SYSUTCDATETIME()
  );
-- Отметки обхода списка (31.10.2026): «видели в круге N» и отпечаток того, что
-- пришло со страницы. Совпал отпечаток — объявление не менялось, и обход
-- трогает только эту узкую таблицу (она вся в памяти базы), а не строку
-- krisha_list в 1,5 ГБ: на S1 эти чтения упирали диск в 100%.
IF OBJECT_ID('dbo.krisha_list_seen', 'U') IS NULL
  CREATE TABLE dbo.krisha_list_seen (
    id       BIGINT       NOT NULL PRIMARY KEY,
    sig      INT          NOT NULL,
    sweep_no INT          NULL,
    seen_at  DATETIME2(0) NOT NULL CONSTRAINT DF_klseen_at DEFAULT SYSUTCDATETIME()
  );
-- Копия номеров перед чисткой (сбойные номера плагина) — чтобы можно было вернуть.
IF OBJECT_ID('dbo.krisha_list_phone_backup', 'U') IS NULL
  CREATE TABLE dbo.krisha_list_phone_backup (
    id        BIGINT        NOT NULL,
    phones    NVARCHAR(300) NULL,
    phones_at DATETIME2(0)  NULL,
    reason    NVARCHAR(60)  NULL,
    backed_at DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()
  );
`;
// Первый номер из списка phones (SQL-выражение для столбца col).
const FIRST_PHONE = (col) => `LEFT(${col}, ISNULL(NULLIF(CHARINDEX(',', ${col}), 0) - 1, LEN(${col})))`;
let listReady = false;
let listReadyPromise = null, listFailedAt = 0;
async function ensureList() {
  if (listReady) return;
  if (listFailedAt && Date.now() - listFailedAt < DDL_RETRY_MS) throw new Error("миграция схемы недавно сорвалась — пауза");
  if (!listReadyPromise) {
    listReadyPromise = (async () => {
      const p = await ddlPool();
      await p.request().batch(SCHEMA_LIST);
      listReady = true;
    })().catch((e) => { listReadyPromise = null; listFailedAt = Date.now(); throw e; });
  }
  await listReadyPromise;
}

// Записать объявление из списка. Один MERGE с OUTPUT: он же говорит, новое
// это или обновление, и какие были цена и состояние — по ним пишем журнал.
async function saveListAdvert(o, sweepNo) {
  const pool = await getPool();
  await ensureList(pool);
  // Строки режем до длины колонок: адрес или заголовок длиннее объявленного
  // драйвер не отправит вовсе (TDS «invalid data length»), а одно такое
  // объявление не должно останавливать весь обход.
  const cut = (v, n) => (v == null || v === "" ? null : String(v).slice(0, n));
  const r = await pool.request()
    .input("id", sql.BigInt, Number(o.id))
    .input("deal", sql.NVarChar(10), cut(o.deal, 10))
    .input("prop", sql.NVarChar(20), cut(o.prop, 20))
    .input("ut", sql.NVarChar(20), cut(o.userType, 20))
    .input("city", sql.NVarChar(40), cut(o.city, 40))
    .input("price", sql.BigInt, o.price == null ? null : Number(o.price))
    .input("rooms", sql.Int, o.rooms == null ? null : Number(o.rooms))
    .input("area", sql.Decimal(9, 2), o.area == null ? null : Number(o.area))
    .input("floor", sql.Int, o.floor == null ? null : Number(o.floor))
    .input("floors", sql.Int, o.floors == null ? null : Number(o.floors))
    .input("cxid", sql.BigInt, o.complexId == null ? null : Number(o.complexId))
    .input("lat", sql.Decimal(11, 7), o.lat == null ? null : Number(o.lat))
    .input("lon", sql.Decimal(11, 7), o.lon == null ? null : Number(o.lon))
    .input("title", sql.NVarChar(300), cut(o.title, 300))
    .input("addr", sql.NVarChar(300), cut(o.addr, 300))
    .input("owner", sql.NVarChar(120), cut(o.ownerName, 120))
    .input("photos", sql.Int, o.photos == null ? null : Number(o.photos))
    .input("photo1", sql.NVarChar(300), cut(o.photo1, 300))
    .input("storage", sql.NVarChar(20), cut(o.storage, 20))
    .input("bumped", sql.Date, o.bumpedOn || null)
    .input("pc", sql.VarChar(2000), require("./krisha-list.js").packPhotos(o.photoUrls))
    .input("sweep", sql.Int, sweepNo == null ? null : Number(sweepNo))
    .input("dist", sql.NVarChar(40), require("./districts.js").districtFor(o.city, o.lat, o.lon))
    .query(`
      MERGE dbo.krisha_list AS t
      USING (SELECT @id AS id) AS s ON t.id = s.id
      WHEN MATCHED THEN UPDATE SET
        deal = @deal, prop = @prop, user_type = @ut, city = COALESCE(@city, t.city),
        price = @price, rooms = @rooms, area = @area, floor = @floor, floors = @floors,
        complex_id = @cxid, lat = @lat, lon = @lon, district = COALESCE(@dist, t.district), title = @title, addr = @addr,
        owner_name = @owner, photos = @photos, photo1 = @photo1, storage = @storage,
        bumped_on = COALESCE(@bumped, t.bumped_on), photos_c = COALESCE(@pc, t.photos_c), photos_json = NULL,
        last_seen = SYSUTCDATETIME(), seen_count = t.seen_count + 1, sweep_no = @sweep
      WHEN NOT MATCHED THEN INSERT
        (id, deal, prop, user_type, city, price, rooms, area, floor, floors, complex_id, lat, lon, district,
         title, addr, owner_name, photos, photo1, storage, bumped_on, photos_c, sweep_no)
        VALUES (@id, @deal, @prop, @ut, @city, @price, @rooms, @area, @floor, @floors, @cxid, @lat, @lon, @dist,
         @title, @addr, @owner, @photos, @photo1, @storage, @bumped, @pc, @sweep)
      OUTPUT $action AS act, deleted.price AS old_price, deleted.storage AS old_storage,
             deleted.bumped_on AS old_bumped;`);
  const row = r.recordset[0] || {};
  const out = { added: row.act === "INSERT", price: false, archived: false, back: false, bump: false };
  const events = [];
  if (out.added) events.push(["new", null, o.price]);
  else {
    const oldP = row.old_price == null ? null : Number(row.old_price);
    if (oldP != null && o.price != null && oldP !== Number(o.price)) { out.price = true; events.push(["price", oldP, o.price]); }
    const was = row.old_storage || null, now = o.storage || null;
    if (was !== now && (was === "live" || now === "live")) {
      if (now === "live") { out.back = true; events.push(["back", null, null]); }
      else { out.archived = true; events.push(["archived", null, null]); }
    }
    // Поднятие: дата на карточке стала позже той, что мы видели. Первое
    // заполнение (раньше даты не было) поднятием не считаем.
    const oldB = row.old_bumped ? new Date(row.old_bumped).toISOString().slice(0, 10) : null;
    if (oldB && o.bumpedOn && o.bumpedOn > oldB) { out.bump = true; events.push(["bump", null, null]); }
  }
  for (const [kind, oldP, newP] of events) {
    await pool.request()
      .input("id", sql.BigInt, Number(o.id)).input("kind", sql.NVarChar(16), kind)
      .input("op", sql.BigInt, oldP == null ? null : Number(oldP)).input("np", sql.BigInt, newP == null ? null : Number(newP))
      .input("sweep", sql.Int, sweepNo == null ? null : Number(sweepNo))
      .query("INSERT INTO dbo.krisha_list_events (id, kind, old_price, new_price, sweep_no) VALUES (@id, @kind, @op, @np, @sweep)");
  }
  return out;
}

// --- Очередь телефонов по списку -------------------------------------------
// Хозяева без номера, живые, свежие первыми: номер надо снять до того, как
// агент уговорит хозяина спрятать объявление. since — не старше этой даты по
// first_seen; deal/prop — необязательные фильтры.
// withCounts=false — только следующий объект, без пересчёта очереди: подсчёт
// по 200 тысячам хозяев на 10 DTU занимает секунды, а плагин зовёт это каждую
// минуту; счётчики кэширует вызывающий.
// deal/prop/city — фильтры; null — без фильтра. Город хранится латиницей
// («almaty»), как его отдаёт разбор списка карты.
// leaseSec > 0 — выданный объект арендуется на столько секунд: одним
// оператором UPDATE … OUTPUT с UPDLOCK/READPAST, чтобы сто вкладок разом не
// получили одно и то же объявление. 0 — просто посмотреть, без аренды.
// deal, prop, city — одно значение, список через запятую в порядке
// приоритета («sale,rent», «flat,house,commercial», «astana,almaty») или
// null (любое). Очередь идёт по ступеням: для каждого вида сделки, для
// каждого типа объекта, для каждого города по очереди — сначала всё
// свежее первой ступени, потом второй. Каждая ступень — отдельный
// запрос TOP (1) по индексу по дате (общая сортировка по приоритету
// стоила секунды). rest — когда перечисленные города пустые, те же
// ступени по остальным городам (и без города); false — только
// перечисленные. Счётчики — одним запросом по всему набору.
//
// Пустые ступени запоминаются на EMPTY_STEP_MS: при десятке ступеней
// иначе каждая выдача начиналась бы с десятка пустых запросов. Новое
// объявление в приоритетной ступени подхватится с задержкой до минуты.
const EMPTY_STEP_MS = 45e3;
const emptyStepUntil = new Map();
function splitList(v) {
  return String(v || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 10);
}
async function nextListOwnerWithoutPhone(since, deal, prop, city, withCounts, leaseSec, rest) {
  const pool = await getPool();
  await ensureList(pool);
  const lease = Math.max(0, Math.min(900, Number(leaseSec) || 0));
  const free = "(phone_lease_until IS NULL OR phone_lease_until <= SYSUTCDATETIME())";
  const deals = splitList(deal), props = splitList(prop), cities = splitList(city);
  const inCond = (col, list, pfx) => list.length ? col + " IN (" + list.map((_, i) => "@" + pfx + i).join(",") + ")" : "1 = 1";
  const readyFor = (dc, pc, cc) => `user_type = 'owner' AND storage = 'live' AND phones IS NULL
        AND first_seen >= @since
        AND ${dc} AND ${pc} AND ${cc}
        AND ISNULL(phone_tries, 0) < 5
        AND (phone_state IS NULL OR phone_state NOT IN (${PHONE_FINAL_SQL}))`;
  const ready = readyFor(inCond("deal", deals, "d"), inCond("prop", props, "p"), inCond("city", cities, "c"));
  const now = "(phone_next_at IS NULL OR phone_next_at <= SYSUTCDATETIME())";
  const req = () => {
    const r = pool.request()
      .input("since", sql.DateTime2, new Date(since))
      .input("lease", sql.Int, lease);
    deals.forEach((v, i) => r.input("d" + i, sql.NVarChar(10), v));
    props.forEach((v, i) => r.input("p" + i, sql.NVarChar(20), v));
    cities.forEach((v, i) => r.input("c" + i, sql.NVarChar(40), v));
    return r;
  };
  const cols = "id, title, deal, prop, city, user_type, price, storage, first_seen, bumped_on, phone_tries, phone_state, phone_lease_until";
  // Ступени: сделка × тип × город, затем (если rest) сделка × тип по остальным городам.
  const steps = [];
  const cityList = cities.length ? cities : [null];
  for (const d of (deals.length ? deals : [null]))
    for (const p of (props.length ? props : [null]))
      for (const c of cityList) steps.push({ d: d, p: p, c: c, rest: false });
  if (cities.length && rest !== false)
    for (const d of (deals.length ? deals : [null]))
      for (const p of (props.length ? props : [null])) steps.push({ d: d, p: p, c: null, rest: true });
  let r = { recordset: [] };
  let fromRest = false;
  const t0 = Date.now();
  for (const st of steps) {
    const key = since + "|" + lease + "|" + (st.d || "") + "|" + (st.p || "") + "|" + (st.c || "") + "|" + st.rest;
    if ((emptyStepUntil.get(key) || 0) > t0) continue;
    const rq = pool.request().input("since", sql.DateTime2, new Date(since)).input("lease", sql.Int, lease);
    if (st.d) rq.input("sd", sql.NVarChar(10), st.d);
    if (st.p) rq.input("sp", sql.NVarChar(20), st.p);
    if (st.c) rq.input("sc", sql.NVarChar(40), st.c);
    const where = readyFor(st.d ? "deal = @sd" : "1 = 1", st.p ? "prop = @sp" : "1 = 1", st.c ? "city = @sc" : "1 = 1");
    r = lease > 0
      ? await rq.query(`
      WITH c AS (
        SELECT TOP (1) ${cols}
        FROM dbo.krisha_list WITH (UPDLOCK, READPAST, ROWLOCK)
        WHERE ${where} AND ${now} AND ${free}
        ORDER BY first_seen DESC)
      UPDATE c SET phone_lease_until = DATEADD(second, @lease, SYSUTCDATETIME())
      OUTPUT ${cols.split(", ").map((x) => "INSERTED." + x).join(", ")}
      OPTION (RECOMPILE)`)
      : await rq.query(`
      SELECT TOP (1) ${cols}
      FROM dbo.krisha_list
      WHERE ${where} AND ${now} AND ${free}
      ORDER BY first_seen DESC
      OPTION (RECOMPILE)`);
    if (r.recordset[0]) { fromRest = st.rest; break; }
    emptyStepUntil.set(key, Date.now() + EMPTY_STEP_MS);
  }
  // Без «, id DESC» в ORDER BY: с ним оптимизатор сортировал все 200 тысяч
  // подходящих строк ради одной, по 10 секунд на вызов; порядок внутри одной
  // секунды нам безразличен. RECOMPILE — чтобы план каждой ступени шёл по
  // фильтрованному индексу с известными константами.
  if (withCounts === false) return { row: r.recordset[0] || null, fromRest: fromRest, left: null, waiting: null, inWork: null };
  const c = (await req().query(`SELECT
              SUM(CASE WHEN ${now} THEN 1 ELSE 0 END) AS ready,
              SUM(CASE WHEN ${now} THEN 0 ELSE 1 END) AS waiting
            FROM dbo.krisha_list WHERE ${ready}`)).recordset[0];
  // Сколько сейчас в работе у вкладок — по маленькому индексу аренды.
  const w = (await pool.request().query(`SELECT COUNT(*) AS n FROM dbo.krisha_list
            WHERE phone_lease_until IS NOT NULL AND phone_lease_until > SYSUTCDATETIME()`)).recordset[0];
  return { row: r.recordset[0] || null, fromRest: fromRest, left: c.ready || 0, waiting: c.waiting || 0, inWork: w.n || 0 };
}

// Продлить аренду выданного объекта; null — объекта нет или номер уже снят.
async function renewListLease(id, sec) {
  const pool = await getPool();
  await ensureList(pool);
  const r = await pool.request()
    .input("id", sql.BigInt, Number(id))
    .input("s", sql.Int, Math.max(30, Math.min(900, Number(sec) || 240)))
    .query(`UPDATE dbo.krisha_list SET phone_lease_until = DATEADD(second, @s, SYSUTCDATETIME())
            OUTPUT INSERTED.phone_lease_until
            WHERE id = @id AND phones IS NULL`);
  return r.recordset[0] ? r.recordset[0].phone_lease_until : null;
}

// Отладка клиентов очереди (телефон с Tasker): что именно клиент прочитал
// с экрана перед отправкой номера. Сырой текст, чтобы по нему подобрать
// правило отбора номеров. Таблица маленькая, старше недели чистим сами.
let debugReady = false;
async function saveObjphoneDebug(id, src, text) {
  const pool = await getPool();
  if (!debugReady) {
    await pool.request().batch(`
IF OBJECT_ID('dbo.objphone_debug', 'U') IS NULL
  CREATE TABLE dbo.objphone_debug (
    n INT IDENTITY(1,1) PRIMARY KEY, at DATETIME2(0) NOT NULL DEFAULT SYSUTCDATETIME(),
    id BIGINT NULL, src NVARCHAR(40) NULL, text NVARCHAR(MAX) NULL);`);
    debugReady = true;
  }
  await pool.request()
    .input("id", sql.BigInt, id ? Number(id) : null)
    .input("src", sql.NVarChar(40), String(src || "").slice(0, 40) || null)
    .input("t", sql.NVarChar(sql.MAX), String(text || "").slice(0, 20000))
    .query("INSERT INTO dbo.objphone_debug (id, src, text) VALUES (@id, @src, @t); DELETE FROM dbo.objphone_debug WHERE at < DATEADD(day, -7, SYSUTCDATETIME())");
}

// --- Лиды для агента: хозяева с номером и свежим сигналом -------------------
// Сигналы: новое (first_seen в окне), поднятие, снижение цены, возврат из
// архива. Статус обзвона — в krisha_leads (одна строка на объявление).
let leadsReady = false;
async function ensureLeads(pool) {
  if (leadsReady) return;
  await pool.request().batch(`
IF OBJECT_ID('dbo.krisha_leads', 'U') IS NULL
  CREATE TABLE dbo.krisha_leads (
    id BIGINT NOT NULL PRIMARY KEY, status NVARCHAR(20) NULL, note NVARCHAR(400) NULL,
    updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_kleads_upd DEFAULT SYSUTCDATETIME());
-- Кто из риэлторов ведёт лид (для рейтинга) и комиссия по закрытой сделке, ₸.
IF COL_LENGTH('dbo.krisha_leads', 'user_id') IS NULL ALTER TABLE dbo.krisha_leads ADD user_id INT NULL;
IF COL_LENGTH('dbo.krisha_leads', 'fee') IS NULL ALTER TABLE dbo.krisha_leads ADD fee BIGINT NULL;
-- Избранное на странице лидов: у каждого риэлтора своё (portal_users.id), у админа — 0.
IF OBJECT_ID('dbo.krisha_lead_favs', 'U') IS NULL
  CREATE TABLE dbo.krisha_lead_favs (
    user_id INT NOT NULL, id BIGINT NOT NULL,
    at DATETIME2(0) NOT NULL CONSTRAINT DF_kfav_at DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_krisha_lead_favs PRIMARY KEY (user_id, id));
-- Избранное своё у каждого сохранённого фильтра (scope — имя фильтра, '' — без фильтра).
-- Ключ меняем на (user_id, scope, id); старое избранное остаётся в '' (миграция копирует его в фильтры отдельно).
IF COL_LENGTH('dbo.krisha_lead_favs', 'scope') IS NULL
BEGIN
  ALTER TABLE dbo.krisha_lead_favs ADD scope NVARCHAR(60) NOT NULL CONSTRAINT DF_kfav_scope DEFAULT '';
  ALTER TABLE dbo.krisha_lead_favs DROP CONSTRAINT PK_krisha_lead_favs;
  EXEC(N'ALTER TABLE dbo.krisha_lead_favs ADD CONSTRAINT PK_krisha_lead_favs PRIMARY KEY (user_id, scope, id)');
END
-- Сохранённые фильтры страницы лидов («мои фильтры»): имя → JSON полей.
IF OBJECT_ID('dbo.krisha_lead_presets', 'U') IS NULL
  CREATE TABLE dbo.krisha_lead_presets (
    user_id INT NOT NULL, name NVARCHAR(60) NOT NULL, data NVARCHAR(4000) NOT NULL,
    at DATETIME2(0) NOT NULL CONSTRAINT DF_kpreset_at DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_krisha_lead_presets PRIMARY KEY (user_id, name));
-- Скрытые («дизлайк»): не показывать это объявление этому пользователю в этом
-- фильтре (scope — имя сохранённого фильтра, '' — без фильтра).
IF OBJECT_ID('dbo.krisha_lead_hides', 'U') IS NULL
  CREATE TABLE dbo.krisha_lead_hides (
    user_id INT NOT NULL, scope NVARCHAR(60) NOT NULL, id BIGINT NOT NULL,
    at DATETIME2(0) NOT NULL CONSTRAINT DF_khide_at DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_krisha_lead_hides PRIMARY KEY (user_id, scope, id));`);
  leadsReady = true;
}

// «Продлевает по кругу» — сколько возвратов из архива считать признаком.
const LEAD_RELIST_MIN = 2;
// Разово: заполнить ev_* у строк, где их ещё нет, порциями по id (возвращает,
// сколько строк прошли; 0 — всё). Дальше колонки ведёт триггер trg_klev_denorm.
async function listEvDenormBackfill(afterId, batch) {
  const pool = await getPool();
  await ensureList(pool);
  const r = pool.request({ requestTimeout: 300000 }).input("after", sql.BigInt, Number(afterId) || 0).input("n", sql.Int, Number(batch) || 20000);
  const res = await r.query(`
    DECLARE @ids TABLE (id BIGINT PRIMARY KEY);
    INSERT INTO @ids SELECT TOP (@n) id FROM dbo.krisha_list WHERE id > @after ORDER BY id;
    UPDATE l SET ev_bump_at = a.bump_at, ev_back_at = a.back_at, ev_arch_at = a.arch_at, backs_all = a.backs,
      ev_price_at = p.at, ev_old_price = p.old_price, ev_new_price = p.new_price
    FROM dbo.krisha_list l JOIN @ids k ON k.id = l.id
    OUTER APPLY (SELECT MAX(CASE WHEN kind = 'bump' THEN at END) AS bump_at, MAX(CASE WHEN kind = 'back' THEN at END) AS back_at,
        MAX(CASE WHEN kind = 'archived' THEN at END) AS arch_at, SUM(CASE WHEN kind = 'back' THEN 1 ELSE 0 END) AS backs
      FROM dbo.krisha_list_events e WHERE e.id = l.id) a
    OUTER APPLY (SELECT TOP (1) at, old_price, new_price FROM dbo.krisha_list_events e WHERE e.id = l.id AND e.kind = 'price' ORDER BY at DESC, ev_id DESC) p;
    SELECT COUNT(*) AS n, MAX(id) AS last FROM @ids;`);
  return res.recordset[0];
}
async function leadsList(f) {
  const pool = await getPool();
  await ensureList(pool);
  await ensureLeads(pool);
  // hours = 0 — сигналы за всё время: окно не ограничивает список, события показываем за месяц.
  const noWin = String(f.hours) === "0";
  const hours = noWin ? 24 * 30 : Math.max(1, Math.min(24 * 30, Number(f.hours) || 72));
  const since = new Date(Date.now() - hours * 3600e3);
  const nul = (v) => (v == null || v === "" || v === "any" ? null : v);
  const r = pool.request({ requestTimeout: 60000 })
    .input("since", sql.DateTime2, since)
    .input("n", sql.Int, Math.max(1, Math.min(500, Number(f.limit) || 200)))
    // offset — сколько пропустить: страница лидов листает по 200.
    .input("off", sql.Int, Math.max(0, Math.min(100000, Number(f.offset) || 0)))
    .input("city", sql.NVarChar(40), nul(f.city))
    .input("deal", sql.NVarChar(10), nul(f.deal))
    .input("prop", sql.NVarChar(20), nul(f.prop))
    .input("rooms", sql.Int, null) // комнаты, сигнал и статус — списками, см. roomsSql/signalSql/statusSql ниже
    .input("pmin", sql.BigInt, nul(f.pmin) == null ? null : Number(f.pmin))
    .input("pmax", sql.BigInt, nul(f.pmax) == null ? null : Number(f.pmax))
    .input("signal", sql.NVarChar(200), String(f.signal || "all").slice(0, 200))
    .input("relist", sql.Int, LEAD_RELIST_MIN)
    .input("status", sql.NVarChar(200), String(f.status || "open").slice(0, 200))
    .input("sort", sql.NVarChar(10), f.sort === "prio" || f.sort === "new" ? f.sort : "sig")
    // Избранное: чьё (fav_user) и «только избранное» — тогда без окна по времени, сигнала и статуса.
    .input("fu", sql.Int, Number.isInteger(Number(f.fav_user)) ? Number(f.fav_user) : 0)
    .input("favonly", sql.Bit, f.favonly === "1" ? 1 : 0)
    .input("hs", sql.NVarChar(60), String(f.scope || "").slice(0, 60))
    // Год от: неизвестный год не отсекаем (его просто нет в данных).
    .input("ymin", sql.Int, Number(f.ymin) >= 1900 && Number(f.ymin) <= 2035 ? Number(f.ymin) : null)
    // Опубликовано за N дней (по дате появления объявления у нас), независимо от сигналов.
    .input("pub", sql.DateTime2, Number(f.pub) >= 1 && Number(f.pub) <= 365 ? new Date(Date.now() - Number(f.pub) * 864e5) : null)
    .input("nowin", sql.Bit, noWin ? 1 : 0)
    // Доля потока: риэлтору видны только объявления с id % N = K (делим район между двумя-тремя).
    .input("pn", sql.Int, Number(f.part_n) >= 2 ? Number(f.part_n) : null)
    .input("pk", sql.Int, Number(f.part_n) >= 2 ? Math.max(0, Number(f.part_k) || 0) % Number(f.part_n) : 0)
    .input("amin", sql.Decimal(9, 2), nul(f.amin) == null || !(Number(f.amin) > 0) ? null : Number(f.amin))
    .input("amax", sql.Decimal(9, 2), nul(f.amax) == null || !(Number(f.amax) > 0) ? null : Number(f.amax))
    .input("fmin", sql.Int, nul(f.fmin) == null || !(Number(f.fmin) > 0) ? null : Number(f.fmin))
    .input("fmax", sql.Int, nul(f.fmax) == null || !(Number(f.fmax) > 0) ? null : Number(f.fmax))
    .input("nfirst", sql.Bit, f.nfirst === "1" ? 1 : 0)
    .input("nlast", sql.Bit, f.nlast === "1" ? 1 : 0)
    // Назначение коммерции — словом из заголовка («склады», «офисы»…).
    .input("use", sql.NVarChar(40), /^[а-яё ,-]{3,40}$/i.test(String(f.use || "")) ? String(f.use) : null);
  // Комнаты, сигналы, статусы — несколько через запятую (галочки на странице).
  // В SQL идут только значения из белых списков, поэтому подставляем текстом.
  const lst = (v) => String(v == null ? "" : v).split(",").map((x) => x.trim()).filter(Boolean);
  const rl = lst(f.rooms).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 4);
  // «4» на странице — это «4+».
  const roomsSql = rl.length ? "AND (l.rooms IN (" + (rl.filter((n) => n < 4).join(",") || "-1") + ")" + (rl.includes(4) ? " OR l.rooms >= 4" : "") + ")" : "";
  const SIG = {
    new: "l.first_seen >= @since", bump: "ev.last_bump IS NOT NULL", price: "pr.new_price < pr.old_price",
    back: "bk.last_back IS NOT NULL", expiring: "x.exp_in BETWEEN 0 AND 1", expired: "x.expired = 1",
    relist: "(l.storage = 'live' AND ba.backs_all >= @relist)",
  };
  const sl = lst(f.signal).filter((k) => SIG[k]);
  const signalSql = sl.length ? "AND (" + sl.map((k) => SIG[k]).join(" OR ") + ")" : "";
  const ST = {
    open: "(s.status IS NULL OR s.status = 'callback')", work: "s.status IN ('meeting', 'deal', 'deposit')",
    called: "s.status = 'called'", callback: "s.status = 'callback'", meeting: "s.status = 'meeting'", deal: "s.status = 'deal'",
    deposit: "s.status = 'deposit'", closed: "s.status = 'closed'", refused: "s.status = 'refused'",
  };
  const stl = f.status == null || f.status === "" ? ["open"] : lst(f.status).filter((k) => ST[k]);
  const statusSql = stl.length && !lst(f.status).includes("all") ? "AND (" + stl.map((k) => ST[k]).join(" OR ") + ")" : "";
  // Районы: список ключей (almaty-bostandykskij, almaty-out); пусто — без фильтра.
  const dl = (Array.isArray(f.districts) ? f.districts : []).map(String).filter((x) => /^[a-z0-9-]{3,40}$/.test(x)).slice(0, 30);
  dl.forEach((d, i) => r.input("dd" + i, sql.NVarChar(40), d));
  // Первый запрос после паузы читает события с диска (~14 с), следующие — 2 с; общий лимит 15 с мал.
  return (await r.query(`
    WITH page AS (SELECT COUNT(*) OVER () AS total, l.id, l.deal, l.prop, l.city, l.district, l.price, l.build_year, l.year_src, l.rooms, l.area, l.floor, l.floors,
      l.first_seen, l.bumped_on,
      ev.last_bump, pr.last_price_at, pr.old_price, pr.new_price, bk.last_back,
      l.storage, x.exp_in, CASE WHEN x.expired = 1 THEN ar.last_archived END AS expired_at, ba.backs_all, ba.last_back_all,
      ag.agents, pp.prio, CASE WHEN fv.id IS NULL THEN 0 ELSE 1 END AS fav,
      s.status, s.note, s.updated_at AS status_at,
      (SELECT MAX(v) FROM (VALUES (CASE WHEN l.first_seen >= @since THEN l.first_seen END), (ev.last_bump), (pr.last_price_at), (bk.last_back),
        (CASE WHEN x.exp_in BETWEEN 0 AND 1 THEN DATEADD(hour, -5, CAST(CAST(DATEADD(hour, 5, SYSUTCDATETIME()) AS date) AS datetime2)) END),
        (CASE WHEN x.expired = 1 THEN ar.last_archived END),
        (CASE WHEN ba.backs_all >= @relist THEN ba.last_back_all END)) AS t(v)) AS sig
    FROM dbo.krisha_list l
    -- События — из колонок строки (ev_*, их ведёт триггер); «за период» — если последнее не раньше @since.
    CROSS APPLY (SELECT CASE WHEN l.ev_bump_at >= @since THEN l.ev_bump_at END AS last_bump) ev
    CROSS APPLY (SELECT CASE WHEN l.ev_price_at >= @since THEN l.ev_price_at END AS last_price_at,
      CASE WHEN l.ev_price_at >= @since THEN l.ev_old_price END AS old_price, CASE WHEN l.ev_price_at >= @since THEN l.ev_new_price END AS new_price) pr
    CROSS APPLY (SELECT CASE WHEN l.ev_back_at >= @since THEN l.ev_back_at END AS last_back) bk
    -- Срок: бесплатное объявление, которое не поднимали и не продлевали, уходит
    -- в архив через 7 дней после даты на карточке (bumped_on, по Алматы). Так
    -- видно по нашей истории: у живых дата не старше 7 дней, а в архив больше
    -- всего уходят ровно на седьмой день. exp_in — сколько дней осталось
    -- (0 — истекает сегодня). expired — ушло в архив по сроку (7–8 дней от
    -- даты), а не снято хозяином раньше, и с тех пор не вернулось.
    CROSS APPLY (SELECT CASE WHEN l.ev_arch_at >= @since THEN l.ev_arch_at END AS last_archived) ar
    -- По кругу: сколько раз объявление возвращалось из архива за всю историю.
    CROSS APPLY (SELECT ISNULL(l.backs_all, 0) AS backs_all, l.ev_back_at AS last_back_all) ba
    CROSS APPLY (SELECT
      CASE WHEN l.storage = 'live' AND l.bumped_on IS NOT NULL
        THEN 7 - DATEDIFF(day, l.bumped_on, CAST(DATEADD(hour, 5, SYSUTCDATETIME()) AS date)) END AS exp_in,
      CASE WHEN l.storage = 'archived' AND ar.last_archived IS NOT NULL AND l.bumped_on IS NOT NULL
        AND DATEDIFF(day, l.bumped_on, CAST(DATEADD(hour, 5, ar.last_archived) AS date)) BETWEEN 7 AND 8 THEN 1 ELSE 0 END AS expired) x
    OUTER APPLY (SELECT COUNT(*) AS agents FROM dbo.krisha_list_matches m WHERE m.owner_id = l.id AND m.photo_match = 1) ag
    -- Приоритет звонка («кому звонить первым»): хозяину сейчас нужнее продать —
    -- снизил цену (сильнее, если на 3%+), истекает или истекло, продлевает по
    -- кругу, вернул из архива; 2–8 недель на рынке — уже понял, что быстро не
    -- выходит; без агентских копий — его ещё никто не обрабатывает. Баллы те же,
    -- что в бейдже на странице (prioWhy).
    CROSS APPLY (SELECT
        (CASE WHEN pr.new_price < pr.old_price THEN 40 + (CASE WHEN pr.new_price <= pr.old_price * 0.97 THEN 10 ELSE 0 END) ELSE 0 END)
      + (CASE WHEN x.exp_in BETWEEN 0 AND 1 THEN 30 WHEN x.expired = 1 THEN 25 ELSE 0 END)
      + (CASE WHEN l.storage = 'live' AND ba.backs_all >= @relist THEN 20 ELSE 0 END)
      + (CASE WHEN bk.last_back IS NOT NULL THEN 10 ELSE 0 END)
      + (CASE WHEN DATEDIFF(day, l.first_seen, SYSUTCDATETIME()) BETWEEN 14 AND 60 THEN 15
              WHEN DATEDIFF(day, l.first_seen, SYSUTCDATETIME()) BETWEEN 7 AND 13 THEN 5
              WHEN DATEDIFF(day, l.first_seen, SYSUTCDATETIME()) > 90 THEN -10 ELSE 0 END)
      + (CASE WHEN ag.agents = 0 THEN 10 ELSE -15 END) AS prio) pp
    LEFT JOIN dbo.krisha_leads s ON s.id = l.id
    LEFT JOIN dbo.krisha_lead_favs fv ON fv.user_id = @fu AND fv.scope = @hs AND fv.id = l.id
    -- Номер не обязателен: плагин собирает номера отдельно, без него — ссылка на Крышу.
    WHERE l.user_type = 'owner' AND (l.storage = 'live' OR x.expired = 1)
      AND (@city IS NULL OR l.city = @city) AND (@deal IS NULL OR l.deal = @deal) AND (@prop IS NULL OR l.prop = @prop)
      ${roomsSql} AND (@pmin IS NULL OR l.price >= @pmin) AND (@pmax IS NULL OR l.price <= @pmax)
      AND (@amin IS NULL OR l.area >= @amin) AND (@amax IS NULL OR l.area <= @amax)
      AND (@fmin IS NULL OR l.floor >= @fmin) AND (@fmax IS NULL OR l.floor <= @fmax)
      AND (@nfirst = 0 OR l.floor > 1) AND (@nlast = 0 OR l.floor < l.floors)
      AND (@use IS NULL OR l.title LIKE N'%' + @use + N'%')
      ${dl.length ? "AND l.district IN (" + dl.map((_, i) => "@dd" + i).join(",") + ")" : ""}
      AND (@favonly = 0 OR fv.id IS NOT NULL)
      AND (@ymin IS NULL OR l.build_year IS NULL OR l.build_year >= @ymin)
      AND (@favonly = 1 OR NOT EXISTS (SELECT 1 FROM dbo.krisha_lead_hides h WHERE h.user_id = @fu AND h.scope = @hs AND h.id = l.id))
      AND (@pub IS NULL OR l.first_seen >= @pub)
      AND (@favonly = 1 OR @nowin = 1 OR l.first_seen >= @since OR l.ev_bump_at >= @since OR l.ev_price_at >= @since OR l.ev_back_at >= @since
        OR x.exp_in BETWEEN 0 AND 1 OR x.expired = 1 OR (l.storage = 'live' AND ba.backs_all >= @relist))
      ${f.favonly === "1" ? "" : signalSql}
      AND (@pn IS NULL OR l.id % @pn = @pk)
      ${f.favonly === "1" ? "" : statusSql}
    -- sig — по последнему событию (поднятие, снижение, возврат, новое); new — по дате появления объявления; prio — кому звонить первым.
    ORDER BY CASE WHEN @sort = 'prio' THEN pp.prio END DESC, CASE WHEN @sort = 'new' THEN l.first_seen END DESC, sig DESC, l.id DESC
    OFFSET @off ROWS FETCH NEXT @n ROWS ONLY)
    -- Сколько раз подняли за период — только для строк этой страницы.
    -- Широкие колонки (фото, адрес, номер) — только для строк страницы: сортировать
    -- 16 тыс. строк вместе со ссылками на фото было основной тратой (20 с).
    SELECT page.*, w.title, w.addr, w.owner_name, w.lat, w.lon, w.photos_c, w.photos_json, w.phones, w.phones_at, eb.bumps FROM page
    JOIN dbo.krisha_list w ON w.id = page.id
    OUTER APPLY (SELECT COUNT(*) AS bumps FROM dbo.krisha_list_events e WHERE e.id = page.id AND e.kind = 'bump' AND e.at >= @since) eb
    ORDER BY CASE WHEN @sort = 'prio' THEN page.prio END DESC, CASE WHEN @sort = 'new' THEN page.first_seen END DESC, page.sig DESC, page.id DESC
    OPTION (RECOMPILE)`)).recordset.map((x) => {
    const o = Object.assign({}, x, { photos: listPhotoUrls(x.photos_c, x.photos_json).slice(0, 30), phones: rawList(x.phones) });
    delete o.photos_c; delete o.photos_json;
    return o;
  });
}

// Сравнение фото по кнопке: фото хозяйского объявления и агентских кандидатов,
// которых ещё не сравнивали (photo_match IS NULL), — до 6 за раз.
async function leadUncheckedCopies(ownerId, limit) {
  const pool = await getPool();
  await ensureList(pool);
  const rq = pool.request().input("id", sql.BigInt, Number(ownerId)).input("n", sql.Int, Math.max(1, Math.min(10, Number(limit) || 6)));
  const owner = (await rq.query("SELECT id, photos_c, photos_json FROM dbo.krisha_list WHERE id = @id")).recordset[0] || null;
  const agents = (await pool.request().input("id", sql.BigInt, Number(ownerId)).input("n", sql.Int, Math.max(1, Math.min(10, Number(limit) || 6))).query(`
    SELECT TOP (@n) m.agent_id, a.photos_c, a.photos_json FROM dbo.krisha_list_matches m
    JOIN dbo.krisha_list a ON a.id = m.agent_id
    WHERE m.owner_id = @id AND m.photo_match IS NULL AND m.human_ok IS NULL
    ORDER BY m.found_at DESC`)).recordset;
  return {
    owner: owner ? listPhotoUrls(owner.photos_c, owner.photos_json) : [],
    agents: agents.map((a) => ({ id: String(a.agent_id), photos: listPhotoUrls(a.photos_c, a.photos_json) })),
  };
}
async function leadSetCopyPhoto(ownerId, agentId, match, conf, why) {
  const pool = await getPool();
  await ensureList(pool);
  await pool.request().input("o", sql.BigInt, Number(ownerId)).input("a", sql.BigInt, Number(agentId))
    .input("m", sql.Bit, match ? 1 : 0).input("c", sql.Decimal(4, 3), Math.max(0, Math.min(1, Number(conf) || 0)))
    .input("w", sql.NVarChar(400), String(why || "").slice(0, 400))
    .query("UPDATE dbo.krisha_list_matches SET photo_match = @m, photo_conf = @c, photo_why = @w WHERE owner_id = @o AND agent_id = @a");
}
// Агентские копии хозяйского объявления — для окна истории на странице лидов.
async function leadCopies(ownerId) {
  const pool = await getPool();
  await ensureList(pool);
  const r = await pool.request().input("id", sql.BigInt, Number(ownerId)).query(`
    SELECT m.agent_id, m.photo_match, m.photo_conf, m.found_at, m.human_ok,
      a.price, a.title, a.user_type, a.owner_name, a.first_seen, a.storage
    FROM dbo.krisha_list_matches m
    LEFT JOIN dbo.krisha_list a ON a.id = m.agent_id
    WHERE m.owner_id = @id
    ORDER BY m.photo_match DESC, m.photo_conf DESC, m.found_at DESC`);
  // Хозяйские объявления с теми же комнатами, этажом/этажностью и площадью (±1,5 м²)
  // в том же ЖК или рядом (~300 м) — хозяин мог снять и выложить заново (kind 'owner').
  const own = await pool.request({ requestTimeout: 60000 }).input("id", sql.BigInt, Number(ownerId)).query(`
    SELECT TOP (10) 'owner' AS kind, o.id AS agent_id, o.first_seen AS found_at, o.price, o.title, o.user_type, o.owner_name, o.first_seen, o.storage
    FROM dbo.krisha_list b
    JOIN dbo.krisha_list o ON o.city = b.city AND o.deal = b.deal AND o.prop = b.prop AND o.user_type = 'owner' AND o.id <> b.id
      AND o.rooms = b.rooms AND o.floor = b.floor AND o.floors = b.floors AND ABS(o.area - b.area) <= 1.5
      AND ((b.complex_id IS NOT NULL AND o.complex_id = b.complex_id) OR (ABS(o.lat - b.lat) < 0.003 AND ABS(o.lon - b.lon) < 0.004))
    WHERE b.id = @id
    ORDER BY o.first_seen DESC`);
  return r.recordset.concat(own.recordset);
}

// Этапы лида: звонил / перезвонить / отказ, дальше встреча → договор (deal) →
// задаток → сделка (closed, с комиссией). userId — риэлтор портала (null — админ).
const LEAD_STATUSES = ["called", "callback", "refused", "meeting", "deal", "deposit", "closed"];
// Короткие запросы страницы лидов могут ждать, пока идёт тяжёлый leadsList (10 DTU) — даём 60 с, а не 15.
// Таймаут на запрос в mssql 12 — только через request({ requestTimeout }); свойство r.timeout он не читает.
function reqT(pool) { return pool.request({ requestTimeout: 60000 }); }
// «Мои фильтры»: список {имя: поля}; сохранить (заменяет) и удалить.
async function leadPresets(userId) {
  const pool = await getPool();
  await ensureLeads(pool);
  const out = {};
  for (const r of (await reqT(pool).input("u", sql.Int, Number(userId) || 0).query("SELECT name, data FROM dbo.krisha_lead_presets WHERE user_id = @u")).recordset) {
    try { out[r.name] = JSON.parse(r.data); } catch { /* битая запись — пропускаем */ }
  }
  return out;
}
async function leadPresetSave(userId, name, data) {
  const n = String(name || "").trim().slice(0, 60), d = JSON.stringify(data || {});
  if (!n || d.length > 4000) throw new Error(!n ? "нет названия" : "слишком большой фильтр");
  const pool = await getPool();
  await ensureLeads(pool);
  await reqT(pool).input("u", sql.Int, Number(userId) || 0).input("n", sql.NVarChar(60), n).input("d", sql.NVarChar(4000), d).query(`
    MERGE dbo.krisha_lead_presets AS t USING (SELECT @u AS user_id, @n AS name) AS s ON t.user_id = s.user_id AND t.name = s.name
    WHEN MATCHED THEN UPDATE SET data = @d, at = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN INSERT (user_id, name, data) VALUES (@u, @n, @d);`);
}
async function leadPresetDel(userId, name) {
  const pool = await getPool();
  await ensureLeads(pool);
  await reqT(pool).input("u", sql.Int, Number(userId) || 0).input("n", sql.NVarChar(60), String(name || "").slice(0, 60))
    .query(`DELETE FROM dbo.krisha_lead_presets WHERE user_id = @u AND name = @n;
      DELETE FROM dbo.krisha_lead_favs WHERE user_id = @u AND scope = @n AND @n <> '';
      DELETE FROM dbo.krisha_lead_hides WHERE user_id = @u AND scope = @n AND @n <> '';`);
}
// Год постройки: источники — разобранные объявления с годом и координатами.
async function listYearSources() {
  const pool = await getPool();
  await ensureList(pool);
  const r = pool.request({ requestTimeout: 120000 });
  return (await r.query("SELECT CAST(lat AS FLOAT) AS lat, CAST(lon AS FLOAT) AS lon, build_year AS y, complex_id AS cx FROM dbo.krisha_objects WHERE build_year BETWEEN 1900 AND 2035 AND lat IS NOT NULL AND lon IS NOT NULL")).recordset;
}
// Хозяйские квартиры без проверки года; неизвестные — перепроверяем раз в 3 дня
// (источников со временем больше).
async function listYearTodo(limit) {
  const pool = await getPool();
  await ensureList(pool);
  const r = pool.request({ requestTimeout: 120000 }).input("n", sql.Int, Math.max(1, Math.min(50000, Number(limit) || 20000)));
  return (await r.query(`SELECT TOP (@n) id, CAST(lat AS FLOAT) AS lat, CAST(lon AS FLOAT) AS lon, complex_id AS cx FROM dbo.krisha_list WITH (INDEX(IX_klist_yeartodo))
    WHERE user_type = 'owner' AND prop = 'flat' AND storage = 'live' AND build_year IS NULL
      AND (year_at IS NULL OR year_at < DATEADD(day, -3, SYSUTCDATETIME()))
    ORDER BY id DESC`)).recordset;
}
async function listYearSave(rows) {
  const pool = await getPool();
  const ok = (rows || []).filter((x) => Number.isSafeInteger(Number(x.id)));
  for (let i = 0; i < ok.length; i += 800) {
    const vals = ok.slice(i, i + 800).map((x) => "(" + Number(x.id) + "," + (Number(x.y) >= 1900 && Number(x.y) <= 2035 ? Number(x.y) : "NULL") + "," +
      (x.src === "cx" || x.src === "nb" ? "'" + x.src + "'" : "NULL") + ")").join(",");
    const r = pool.request({ requestTimeout: 120000 });
    await r.query("UPDATE l SET build_year = v.y, year_src = v.s, year_at = SYSUTCDATETIME() FROM dbo.krisha_list l JOIN (VALUES " + vals + ") v(id, y, s) ON v.id = l.id");
  }
  return ok.length;
}
async function leadSetHide(userId, scope, id, on) {
  const pool = await getPool();
  await ensureLeads(pool);
  const rq = reqT(pool).input("u", sql.Int, Number(userId) || 0).input("s", sql.NVarChar(60), String(scope || "").slice(0, 60)).input("id", sql.BigInt, Number(id));
  await rq.query(on
    ? "IF NOT EXISTS (SELECT 1 FROM dbo.krisha_lead_hides WHERE user_id = @u AND scope = @s AND id = @id) INSERT INTO dbo.krisha_lead_hides (user_id, scope, id) VALUES (@u, @s, @id)"
    : "DELETE FROM dbo.krisha_lead_hides WHERE user_id = @u AND scope = @s AND id = @id");
  return !!on;
}
async function leadSetFav(userId, id, on, scope) {
  const pool = await getPool();
  await ensureLeads(pool);
  const rq = reqT(pool).input("u", sql.Int, Number(userId) || 0).input("id", sql.BigInt, Number(id)).input("s", sql.NVarChar(60), String(scope || "").slice(0, 60));
  await rq.query(on
    ? "IF NOT EXISTS (SELECT 1 FROM dbo.krisha_lead_favs WHERE user_id = @u AND scope = @s AND id = @id) INSERT INTO dbo.krisha_lead_favs (user_id, scope, id) VALUES (@u, @s, @id)"
    : "DELETE FROM dbo.krisha_lead_favs WHERE user_id = @u AND scope = @s AND id = @id");
  return !!on;
}
async function leadSetStatus(id, status, note, userId, fee) {
  const pool = await getPool();
  await ensureLeads(pool);
  const st = LEAD_STATUSES.includes(status) ? status : null;
  const fe = st === "closed" && Number(String(fee || "").replace(/\D/g, "")) > 0 ? Number(String(fee).replace(/\D/g, "")) : null;
  await pool.request().input("id", sql.BigInt, Number(id)).input("st", sql.NVarChar(20), st)
    .input("note", sql.NVarChar(400), note ? String(note).slice(0, 400) : null)
    .input("u", sql.Int, userId ? Number(userId) : null).input("fee", sql.BigInt, fe).query(`
    MERGE dbo.krisha_leads AS t USING (SELECT @id AS id) AS s ON t.id = s.id
    WHEN MATCHED THEN UPDATE SET status = @st, note = COALESCE(@note, t.note), updated_at = SYSUTCDATETIME(),
      user_id = COALESCE(@u, t.user_id), fee = CASE WHEN @st = 'closed' THEN COALESCE(@fee, t.fee) ELSE NULL END
    WHEN NOT MATCHED THEN INSERT (id, status, note, user_id, fee) VALUES (@id, @st, @note, @u, @fee);`);
  return st;
}

// Прилипшие номера. Приложение Крыши показывает в шторке телефонов номера
// прошлых объявлений; свой номер объявления всегда первый. Номер, который
// где-то стоит первым, — настоящий (хозяин с несколькими объявлениями);
// номер, который нигде не первый, но встречается не в одном объявлении, —
// прилипший. Две защиты: при сохранении (dropKnownSticky) и регулярная
// чистка свежих строк (cleanStickyPhones), потому что при сохранении номер
// мог быть ещё неизвестен базе.
// Множества «где-то первый» и «где-то не первый» строятся одним проходом по
// строкам с номером (десятки тысяч) раз в пять минут; поиск LIKE по каждому
// номеру был полным сканом таблицы на каждое сохранение.
let stickyCache = { at: 0, firsts: new Set(), nonFirst: new Set() };
async function stickySets(pool) {
  if (Date.now() - stickyCache.at < 300e3) return stickyCache;
  const r = await pool.request().query("SELECT phones FROM dbo.krisha_list WHERE phones IS NOT NULL");
  const firsts = new Set(), nonFirst = new Set();
  for (const x of r.recordset) {
    const parts = String(x.phones).split(",");
    firsts.add(parts[0]);
    for (let i = 1; i < parts.length; i++) nonFirst.add(parts[i]);
  }
  stickyCache = { at: Date.now(), firsts: firsts, nonFirst: nonFirst };
  return stickyCache;
}
async function dropKnownSticky(id, phones) {
  if (!phones || phones.length < 2) return { kept: phones || [], dropped: [] };
  const c = await stickySets(await getPool());
  const kept = [phones[0]], dropped = [];
  for (const p of phones.slice(1)) {
    if (c.nonFirst.has(p) && !c.firsts.has(p)) dropped.push(p); else kept.push(p);
  }
  // Эту отправку учитываем сразу: следующее объявление с тем же лишним номером его уже не пропустит.
  c.firsts.add(phones[0]);
  for (let i = 1; i < phones.length; i++) c.nonFirst.add(phones[i]);
  return { kept: kept, dropped: dropped };
}

async function cleanStickyPhones(hours) {
  const pool = await getPool();
  const every = (await pool.request().query("SELECT phones FROM dbo.krisha_list WHERE phones IS NOT NULL")).recordset;
  const firsts = new Set(), cnt = new Map();
  for (const x of every) { const parts = String(x.phones).split(","); firsts.add(parts[0]); for (const n of parts) cnt.set(n, (cnt.get(n) || 0) + 1); }
  const rows = (await pool.request().input("h", sql.Int, Math.max(1, Number(hours) || 48)).query(`
    SELECT id, phones FROM dbo.krisha_list
    WHERE phones LIKE '%,%' AND phones_at >= DATEADD(hour, -@h, SYSUTCDATETIME())`)).recordset;
  let fixed = 0, removed = 0;
  for (const x of rows) {
    const parts = String(x.phones).split(",");
    const keep = parts.filter((n, i) => i === 0 || !((cnt.get(n) || 0) >= 2 && !firsts.has(n)));
    if (keep.length !== parts.length) {
      await pool.request().input("id", sql.BigInt, x.id).input("ph", sql.NVarChar(300), keep.join(","))
        .query("UPDATE dbo.krisha_list SET phones = @ph WHERE id = @id");
      fixed++; removed += parts.length - keep.length;
    }
  }
  return { rows: fixed, removed: removed };
}

// Снятые объявления. Список карты показывает только живые, поэтому «снято»
// узнаётся по отсутствию: чего не было два полных круга подряд (круг — час
// с небольшим), помечаем storage = archived и пишем событие. Появится снова —
// MERGE вернёт в live с событием back. Пачками по 5 000, чтобы не держать
// одну длинную транзакцию: в первый раз таких десятки тысяч.
async function archiveMissingList(sweepNo) {
  const pool = await getPool();
  await ensureList(pool);
  // Три круга подряд и не меньше четырёх часов: поднятое во время круга
  // объявление проскакивает мимо курсора, и два промаха подряд у ежедневно
  // поднимаемых — обычное дело (половина «снятых» возвращалась через час).
  const cutoff = Number(sweepNo) - 2; // не видели ни в N-2, ни в N-1, ни в N
  if (!(cutoff > 1)) return { archived: 0, cutoff: cutoff };
  let total = 0;
  for (let i = 0; i < 60; i++) {
    const r = await pool.request().input("c", sql.Int, cutoff).input("s", sql.Int, Number(sweepNo)).query(`
      DECLARE @ids TABLE (id BIGINT);
      -- Неизменившиеся объявления отмечаются только в krisha_list_seen
      -- (см. saveListAdverts): «не видели» — когда старо и там, и там.
      UPDATE TOP (5000) l SET storage = 'archived'
        OUTPUT inserted.id INTO @ids
        FROM dbo.krisha_list l LEFT JOIN dbo.krisha_list_seen s ON s.id = l.id
        WHERE l.storage = 'live' AND (l.sweep_no IS NULL OR l.sweep_no < @c)
          AND l.last_seen < DATEADD(hour, -4, SYSUTCDATETIME())
          AND (s.id IS NULL OR ((s.sweep_no IS NULL OR s.sweep_no < @c) AND s.seen_at < DATEADD(hour, -4, SYSUTCDATETIME())));
      DELETE s FROM dbo.krisha_list_seen s JOIN @ids i ON i.id = s.id;
      INSERT INTO dbo.krisha_list_events (id, kind, sweep_no) SELECT id, 'archived', @s FROM @ids;
      SELECT COUNT(*) AS n FROM @ids`);
    const n = r.recordset[0].n || 0;
    total += n;
    if (n < 5000) break;
  }
  return { archived: total, cutoff: cutoff };
}

async function markListPhoneMiss(id, reason) {
  const key = PHONE_MISS[reason] ? reason : "error";
  const rule = PHONE_MISS[key];
  const pool = await getPool();
  await ensureList(pool);
  // Плагин или телефон увидели, что объявления нет: это и есть «снято».
  if (key === "archived" || key === "not_found") {
    await pool.request().input("id", sql.BigInt, Number(id)).query(`
      DECLARE @ids TABLE (id BIGINT);
      UPDATE dbo.krisha_list SET storage = 'archived' OUTPUT inserted.id INTO @ids WHERE id = @id AND storage = 'live';
      -- Отпечаток долой: вернётся в выдачу — обход запишет его целиком (событие back).
      DELETE s FROM dbo.krisha_list_seen s JOIN @ids i ON i.id = s.id;
      INSERT INTO dbo.krisha_list_events (id, kind) SELECT id, 'archived' FROM @ids`).catch(() => {});
  }
  const r = await pool.request()
    .input("id", sql.BigInt, Number(id))
    .input("st", sql.NVarChar(20), key)
    .input("min", sql.Int, rule.retryMin || 0)
    .query(`
      UPDATE dbo.krisha_list
      SET phone_tries = ISNULL(phone_tries, 0) + 1,
          phone_state = @st, phone_lease_until = NULL,
          phone_next_at = CASE WHEN @min > 0
            THEN DATEADD(minute, @min * (ISNULL(phone_tries, 0) + 1), SYSUTCDATETIME())
            ELSE NULL END
      OUTPUT INSERTED.phone_tries, INSERTED.phone_next_at
      WHERE id = @id`);
  const row = r.recordset[0] || {};
  const tries = row.phone_tries || 0;
  return { state: key, tries: tries, final: !!rule.final || tries >= 5,
           next_at: row.phone_next_at ? new Date(row.phone_next_at).toISOString() : null };
}

async function listPhonesGet(id) {
  const pool = await getPool();
  await ensureList(pool);
  const r = await pool.request().input("id", sql.BigInt, Number(id))
    .query("SELECT phones FROM dbo.krisha_list WHERE id = @id");
  return r.recordset.length ? rawList(r.recordset[0].phones) : [];
}

async function addListPhones(id, phones) {
  const pool = await getPool();
  await ensureList(pool);
  const cur = await listPhonesGet(id);
  const merged = cur.slice();
  for (const p of phones || []) if (p && !merged.includes(p)) merged.push(p);
  await pool.request()
    .input("id", sql.BigInt, Number(id))
    .input("ph", sql.NVarChar(300), merged.length ? merged.join(",") : null)
    .query(`UPDATE dbo.krisha_list
            SET phones = @ph, phones_at = SYSUTCDATETIME(),
                phone_state = CASE WHEN @ph IS NULL THEN NULL ELSE 'ok' END, phone_next_at = NULL, phone_lease_until = NULL
            WHERE id = @id`);
  return merged;
}

// Сколько объявлений «от хозяина» с тем же первым номером, что у этого.
// Больше трёх — номер чужой: прилип в приложении Крыши (так +7 702 210 05 00
// за 16 минут встал к 54 квартирам) или это агент под видом хозяина. Такой
// номер в Instagram не отдаём.
async function phoneSharedCount(id) {
  const pool = await getPool();
  await ensureList(pool);
  const r = await pool.request().input("id", sql.BigInt, Number(id)).query(`
    DECLARE @p NVARCHAR(300) = (SELECT phones FROM dbo.krisha_list WHERE id = @id);
    IF @p IS NULL OR @p = '' SELECT 0 AS n, NULL AS p ELSE BEGIN
      DECLARE @f NVARCHAR(40) = LEFT(@p, ISNULL(NULLIF(CHARINDEX(',', @p), 0) - 1, LEN(@p)));
      SELECT COUNT(*) AS n, @f AS p FROM dbo.krisha_list WITH (INDEX(IX_klist_phones))
      WHERE phones IS NOT NULL AND user_type = 'owner' AND phones LIKE @f + '%';
    END`);
  return r.recordset[0] || { n: 0, p: null };
}
// Номер прилип: тот же номер первым только что (за hours часов) записан к
// другому объявлению «от хозяина» другого автора. Так было и с парами:
// номер Жанны (аренда, 32Б мкр) через 6 секунд записался к Таугулю.
// Возвращает id того объявления или null.
async function stickyFirstPhone(id, phone, hours) {
  if (!phone) return null;
  const pool = await getPool();
  await ensureList(pool);
  const r = await pool.request().input("id", sql.BigInt, Number(id)).input("p", sql.NVarChar(40), String(phone))
    .input("h", sql.Int, Math.max(1, Number(hours) || 3)).query(`
    DECLARE @me NVARCHAR(200) = (SELECT NULLIF(LTRIM(RTRIM(owner_name)), '') FROM dbo.krisha_list WHERE id = @id);
    SELECT TOP 1 o.id FROM dbo.krisha_list o WITH (INDEX(IX_klist_withphone))
    WHERE o.phones_at >= DATEADD(hour, -@h, SYSUTCDATETIME()) AND o.id <> @id AND o.user_type = 'owner'
      AND (o.phones = @p OR o.phones LIKE @p + ',%')
      -- Тот же автор (одно имя на обоих) — его же вторая квартира, не прилипание.
      AND NOT (@me IS NOT NULL AND NULLIF(LTRIM(RTRIM(o.owner_name)), '') = @me)`);
  return r.recordset[0] ? String(r.recordset[0].id) : null;
}
// Номер не приняли (прилип) — попробовать это объявление ещё раз позже.
async function listPhoneRetryLater(id, minutes) {
  const pool = await getPool();
  await ensureList(pool);
  await pool.request().input("id", sql.BigInt, Number(id)).input("m", sql.Int, Math.max(1, Number(minutes) || 30))
    .query("UPDATE dbo.krisha_list SET phone_tries = ISNULL(phone_tries, 0) + 1, phone_next_at = DATEADD(minute, @m, SYSUTCDATETIME()), phone_lease_until = NULL WHERE id = @id AND phones IS NULL");
}

async function setListPhones(id, phones) {
  const pool = await getPool();
  await ensureList(pool);
  const clean = [];
  for (const p of phones || []) if (p && !clean.includes(p)) clean.push(p);
  await pool.request()
    .input("id", sql.BigInt, Number(id))
    .input("ph", sql.NVarChar(300), clean.length ? clean.join(",") : null)
    .query(`UPDATE dbo.krisha_list
            SET phones = @ph, phones_at = SYSUTCDATETIME(),
                phone_state = CASE WHEN @ph IS NULL THEN NULL ELSE 'ok' END, phone_next_at = NULL, phone_lease_until = NULL
            WHERE id = @id`);
  return clean;
}

// --- Поиск хозяина по списку -------------------------------------------------
// Агентские объявления, для которых ещё не искали; есть по чему опознать дом.
// Сначала непроверенные (свежие первыми); если их меньше лимита — добираем
// перепроверкой: живые агентские без находок, проверенные раньше, чем
// researchDays назад. База растёт, и то, что не нашлось вчера по половине
// базы, сегодня может найтись.
// Запросы прохода — через reqT (60 с), а не на дефолтных 15: на 15 секундах
// matchlist падал целиком, и падал на первом же запросе, то есть не искал
// вообще ничего (02.11.2026). IX_klist_research2 вернул их в миллисекунды, а таймаут
// здесь — чтобы следующее замедление отняло у прохода проход, а не неделю.
async function agentsToMatchList(limit, researchDays) {
  const pool = await getPool();
  await ensureList(pool);
  const n = Number(limit) || 100;
  const cols = `id, deal, prop, city, area, rooms, floor, floors, complex_id, lat, lon,
      price, title, addr, user_type, first_seen, bumped_on, photos_c, photos_json, searched_at`;
  const fresh = (await reqT(pool).input("n", sql.Int, n).query(`
    SELECT TOP (@n) ${cols}
    FROM dbo.krisha_list
    WHERE searched_at IS NULL
      AND user_type IN ('specialist', 'company', 'agent')
      AND area IS NOT NULL
      AND (complex_id IS NOT NULL OR lat IS NOT NULL)
    ORDER BY first_seen DESC`)).recordset;
  if (fresh.length >= n) return fresh;
  const again = (await reqT(pool).input("n", sql.Int, n - fresh.length)
    .input("d", sql.Int, Math.max(1, Number(researchDays) || 3)).query(`
    SELECT TOP (@n) ${cols}
    FROM dbo.krisha_list
    WHERE match_count = 0 AND searched_at < DATEADD(day, -@d, SYSUTCDATETIME())
      AND storage = 'live'
      AND user_type IN ('specialist', 'company', 'agent')
      AND area IS NOT NULL
      AND (complex_id IS NOT NULL OR lat IS NOT NULL)
    ORDER BY searched_at ASC`)).recordset;
  return fresh.concat(again.map((r) => Object.assign(r, { research: true })));
}

// Хозяева той же квартиры среди ВСЕХ наших, включая архив: хозяин по просьбе
// агента прячет объявление, и найти его можно только у себя. Дом — по ЖК или
// координатам (~120 м: агент часто ставит точку не на тот подъезд); дальше
// комнаты, площадь ±6% (не меньше 1,5 м²), этаж и этажность ±1 — агент и
// хозяин пишут их по-разному. Сначала точные (дом ~70 м, площадь ±3%, этаж и
// этажность как есть): если они есть — только они, иначе в большом ЖК соседи
// по широким допускам вытесняют настоящего хозяина из limit. Широкие — только
// когда точных нет, так и фото-сверка (Gemini) не раздувается.
// Проверка на 100 агентских Алматы (10.10.2026): точные — хозяин подтверждён
// фото у 21; широкие добавили ещё 5 (гео 116–133 м, площадь 73/70, этажность 9/10).
// Сам факт архивации признаком не считается и баллов не даёт.
async function findListOwners(q, limit) {
  const pool = await getPool();
  await ensureList(pool);
  const area = Number(q.area);
  if (!area) return [];
  const tol = Math.max(1.5, area * 0.06);
  const near = Math.max(1, area * 0.03);
  const r = await reqT(pool)
    .input("deal", sql.NVarChar(10), q.deal || null)
    .input("prop", sql.NVarChar(20), q.prop || null)
    .input("lo", sql.Decimal(9, 2), area - tol)
    .input("hi", sql.Decimal(9, 2), area + tol)
    .input("area", sql.Decimal(9, 2), area)
    .input("near", sql.Decimal(9, 2), near)
    .input("rooms", sql.Int, q.rooms ? Number(q.rooms) : null)
    .input("floor", sql.Int, q.floor ? Number(q.floor) : null)
    .input("floors", sql.Int, q.floors ? Number(q.floors) : null)
    .input("cxid", sql.BigInt, q.complexId ? Number(q.complexId) : null)
    .input("lat", sql.Decimal(11, 7), q.lat == null ? null : Number(q.lat))
    .input("lon", sql.Decimal(11, 7), q.lon == null ? null : Number(q.lon))
    .input("exid", sql.BigInt, q.id ? Number(q.id) : null)
    .input("n", sql.Int, Number(limit) || 6)
    // Кандидаты — двумя поисками по индексам (тот же ЖК; прямоугольник вокруг
    // точки), потом прежние условия на этих строках. Раньше «ЖК ИЛИ ABS(lat -
    // @lat) < …» не давало базе взять ни один индекс — шёл скан таблицы, ~15 000
    // чтений на запрос и треть процессора базы (24.10.2026).
    .query(`
      WITH ids AS (
        SELECT id FROM dbo.krisha_list WHERE @cxid IS NOT NULL AND complex_id = @cxid AND user_type = 'owner'
        UNION
        SELECT id FROM dbo.krisha_list WHERE @lat IS NOT NULL AND user_type = 'owner'
          AND lat BETWEEN @lat - 0.0011 AND @lat + 0.0011 AND lon BETWEEN @lon - 0.0014 AND @lon + 0.0014
      )
      SELECT TOP (@n) f.id, f.deal, f.prop, f.user_type, f.city, f.area, f.rooms, f.floor, f.floors,
        f.complex_id, f.lat, f.lon, f.price, f.title, f.addr, f.storage, f.first_seen, f.bumped_on,
        f.phones, f.photos_c, f.photos_json, arch.at AS archived_at,
        IIF(@cxid IS NOT NULL AND f.complex_id = @cxid, 4, 0)
          + IIF(@lat IS NOT NULL AND f.lat IS NOT NULL
                AND ABS(f.lat - @lat) < 0.0006 AND ABS(f.lon - @lon) < 0.0008, 6,
              IIF(@lat IS NOT NULL AND f.lat IS NOT NULL
                AND ABS(f.lat - @lat) < 0.0011 AND ABS(f.lon - @lon) < 0.0014, 3, 0))
          + IIF(@rooms IS NOT NULL AND f.rooms = @rooms, 2, 0)
          + IIF(ABS(f.area - @area) <= @near, 2, 0)
          + IIF(@floor IS NOT NULL AND f.floor = @floor, 2, IIF(@floor IS NOT NULL AND ABS(f.floor - @floor) = 1, 1, 0))
          + IIF(@floors IS NOT NULL AND f.floors = @floors, 1, 0) AS score,
        IIF(ABS(f.area - @area) <= @near
          AND (@floor IS NULL OR f.floor IS NULL OR f.floor = @floor)
          AND (@floors IS NULL OR f.floors IS NULL OR f.floors = @floors)
          AND ((@cxid IS NOT NULL AND f.complex_id = @cxid)
            OR (@lat IS NOT NULL AND f.lat IS NOT NULL
                AND ABS(f.lat - @lat) < 0.0006 AND ABS(f.lon - @lon) < 0.0008)), 1, 0) AS strict
      FROM ids
      JOIN dbo.krisha_list f ON f.id = ids.id
      OUTER APPLY (SELECT MAX(e.at) AS at FROM dbo.krisha_list_events e WHERE e.id = f.id AND e.kind = 'archived') arch
      WHERE f.user_type = 'owner'
        AND (f.phones IS NULL OR NOT EXISTS (SELECT 1 FROM dbo.agent_phones ap WHERE ap.phone = ${FIRST_PHONE("f.phones")}))
        AND (@exid IS NULL OR f.id <> @exid)
        AND (@deal IS NULL OR f.deal = @deal)
        AND (@prop IS NULL OR f.prop = @prop)
        AND f.area BETWEEN @lo AND @hi
        AND (@rooms IS NULL OR f.rooms IS NULL OR f.rooms = @rooms)
        AND (@floor IS NULL OR f.floor IS NULL OR ABS(f.floor - @floor) <= 1)
        AND (@floors IS NULL OR f.floors IS NULL OR ABS(f.floors - @floors) <= 1)
        AND (
          (@cxid IS NOT NULL AND f.complex_id = @cxid)
          OR (@lat IS NOT NULL AND f.lat IS NOT NULL
              AND ABS(f.lat - @lat) < 0.0011 AND ABS(f.lon - @lon) < 0.0014)
        )
      ORDER BY strict DESC, score DESC, ABS(f.area - @area), f.id DESC`);
  const rows = r.recordset;
  return rows.some((x) => x.strict) ? rows.filter((x) => x.strict) : rows;
}

async function recordListSearched(id, count, topId) {
  const pool = await getPool();
  await reqT(pool)
    .input("id", sql.BigInt, Number(id)).input("n", sql.Int, Number(count) || 0)
    .input("top", sql.BigInt, topId == null ? null : Number(topId))
    .query("UPDATE dbo.krisha_list SET searched_at = SYSUTCDATETIME(), match_count = @n, match_top = @top WHERE id = @id");
}

async function logListMatch(m) {
  const pool = await getPool();
  await reqT(pool)
    .input("a", sql.BigInt, Number(m.agentId)).input("o", sql.BigInt, Number(m.ownerId))
    .input("ps", sql.Int, m.paramScore == null ? null : Number(m.paramScore))
    .input("pm", sql.Bit, m.photoMatch == null ? null : (m.photoMatch ? 1 : 0))
    .input("pc", sql.Float, m.photoConf == null ? null : Number(m.photoConf))
    .input("pw", sql.NVarChar(400), m.photoWhy ? String(m.photoWhy).slice(0, 400) : null)
    .input("ar", sql.DateTime2, m.archivedAt ? new Date(m.archivedAt) : null)
    .query(`INSERT INTO dbo.krisha_list_matches (agent_id, owner_id, param_score, photo_match, photo_conf, photo_why, archived_at)
            VALUES (@a, @o, @ps, @pm, @pc, @pw, @ar)`);
}

// Два подсчёта по всей таблице; зовут каждые 10 минут (конец поиска, монитор),
// а цифры за 10 минут почти не меняются.
let matchStatsCache = { at: 0, v: null };
async function listMatchStats() {
  if (matchStatsCache.v && Date.now() - matchStatsCache.at < 10 * 60e3) return matchStatsCache.v;
  const v = await listMatchStatsRead();
  matchStatsCache = { at: Date.now(), v: v };
  return v;
}
async function listMatchStatsRead() {
  const pool = await getPool();
  await ensureList(pool);
  const t = (await reqT(pool).query(`
    SELECT COUNT(*) AS searched,
      SUM(CASE WHEN match_count > 0 THEN 1 ELSE 0 END) AS matched
    FROM dbo.krisha_list WHERE searched_at IS NOT NULL`)).recordset[0];
  const p = (await reqT(pool).query(`
    SELECT COUNT(*) AS candidates,
      SUM(CASE WHEN photo_match = 1 AND photo_conf >= 0.7 THEN 1 ELSE 0 END) AS photo_confirmed,
      SUM(CASE WHEN archived_at IS NOT NULL THEN 1 ELSE 0 END) AS owner_archived,
      SUM(CASE WHEN human_ok = 1 THEN 1 ELSE 0 END) AS human_yes,
      SUM(CASE WHEN human_ok = 0 THEN 1 ELSE 0 END) AS human_no
    FROM dbo.krisha_list_matches`)).recordset[0];
  return { total: t, candidates: p };
}

// Хронология одного объявления: текущее состояние и все события по порядку.
async function listHistory(id) {
  const pool = await getPool();
  await ensureList(pool);
  const row = (await pool.request().input("id", sql.BigInt, Number(id)).query(`
    SELECT id, deal, prop, user_type, city, district, price, rooms, area, floor, floors, complex_id, lat, lon, title, addr,
      owner_name, photos, storage, bumped_on, first_seen, last_seen, seen_count, phones, phones_at, phone_state
    FROM dbo.krisha_list WHERE id = @id`)).recordset[0] || null;
  const events = (await pool.request().input("id", sql.BigInt, Number(id)).query(`
    SELECT at, kind, old_price, new_price FROM dbo.krisha_list_events WHERE id = @id ORDER BY at, ev_id`)).recordset;
  return { item: row, events: events };
}

// Бот: что мы знаем об объявлении по присланной ссылке. Само объявление из
// krisha_list (с телефонами, если сняты) и, когда оно от посредника, —
// подтверждённый оригинал от хозяина: отмеченный вручную или совпавший по
// фото и не отклонённый вручную. Телефоны — списками.
async function botLookup(id) {
  const pool = await getPool();
  await ensureList(pool);
  const cols = "id, deal, prop, user_type, city, price, rooms, area, floor, floors, title, addr, storage, phones, phones_at";
  const item = (await pool.request().input("id", sql.BigInt, Number(id))
    .query(`SELECT ${cols} FROM dbo.krisha_list WHERE id = @id`)).recordset[0] || null;
  let owner = null;
  if (item) {
    owner = (await pool.request().input("id", sql.BigInt, Number(id)).query(`
      SELECT TOP (1) ${cols.split(", ").map((c) => "o." + c).join(", ")}, m.photo_match, m.photo_conf, m.human_ok
      FROM dbo.krisha_list_matches m
      JOIN dbo.krisha_list o ON o.id = m.owner_id
      WHERE m.agent_id = @id AND (m.human_ok = 1 OR (m.photo_match = 1 AND m.human_ok IS NULL))
      ORDER BY m.human_ok DESC, m.photo_conf DESC, m.found_at DESC`)).recordset[0] || null;
  }
  const agentSet = new Set();
  const firsts = [item, owner].filter((x) => x && x.phones).map((x) => String(x.phones).split(",")[0]);
  if (firsts.length) {
    const rq = pool.request();
    firsts.forEach((p, i) => rq.input("p" + i, sql.NVarChar(40), p));
    (await rq.query("SELECT phone FROM dbo.agent_phones WHERE phone IN (" + firsts.map((_, i) => "@p" + i).join(",") + ")")).recordset
      .forEach((r) => agentSet.add(r.phone));
  }
  if (owner && owner.phones && agentSet.has(String(owner.phones).split(",")[0])) owner = null;
  if (item && item.user_type === "owner" && item.phones && agentSet.has(String(item.phones).split(",")[0])) item.user_type = "specialist";
  if (item) item.phones = rawList(item.phones);
  if (owner) owner.phones = rawList(owner.phones);
  return { item: item, owner: owner };
}

// Удалить пользователя бота целиком — запись и журнал его обращений. Для
// регрессионных проверок: после удаления следующее сообщение снова считается
// первым (приветствие, уведомление админам).
async function deleteUser(id) {
  const pool = await getPool();
  const r = await pool.request().input("id", sql.BigInt, Number(id)).query(`
    DELETE FROM dbo.bot_requests WHERE user_id = @id;
    SELECT @@ROWCOUNT AS requests;
    DELETE FROM dbo.users WHERE id = @id;
    SELECT @@ROWCOUNT AS users;`);
  const rs = r.recordsets || [];
  return { requests: rs[0] && rs[0][0] ? Number(rs[0][0].requests) : 0, users: rs[1] && rs[1][0] ? Number(rs[1][0].users) : 0 };
}

// --- Оплата открытий Telegram Stars -----------------------------------
// Баланс звёзд у пользователя, платежи (по charge id, идемпотентно) и
// открытия контактов: одно объявление один раз за пользователя, повторно
// показываем бесплатно. Схема заводится при первом обращении, как у звонков.
const SCHEMA_STARS = `
IF COL_LENGTH('dbo.users', 'stars_balance') IS NULL
  ALTER TABLE dbo.users ADD stars_balance INT NOT NULL CONSTRAINT DF_users_stars DEFAULT 0;
IF OBJECT_ID('dbo.star_payments', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.star_payments (
    charge_id   NVARCHAR(128) NOT NULL PRIMARY KEY,   -- telegram_payment_charge_id
    user_id     BIGINT        NOT NULL,
    stars       INT           NOT NULL,
    payload     NVARCHAR(100) NULL,                   -- reveal:<id> | topup:<n>
    at          DATETIME2(0)  NOT NULL CONSTRAINT DF_spay_at DEFAULT SYSUTCDATETIME(),
    refunded_at DATETIME2(0)  NULL
  );
  CREATE INDEX IX_spay_user ON dbo.star_payments (user_id, at DESC);
END
IF OBJECT_ID('dbo.reveals', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.reveals (
    id         BIGINT IDENTITY(1,1) PRIMARY KEY,
    user_id    BIGINT       NOT NULL,
    listing_id BIGINT       NOT NULL,   -- что прислали
    owner_id   BIGINT       NULL,       -- чей телефон отдали (хозяин)
    deal       NVARCHAR(10) NULL,
    stars      INT          NOT NULL,
    at         DATETIME2(0) NOT NULL CONSTRAINT DF_reveals_at DEFAULT SYSUTCDATETIME()
  );
  CREATE UNIQUE INDEX UX_reveals_user_listing ON dbo.reveals (user_id, listing_id);
END
`;
let starsReady = false, starsReadyPromise = null, starsFailedAt = 0;
async function ensureStars() {
  if (starsReady) return;
  if (starsFailedAt && Date.now() - starsFailedAt < DDL_RETRY_MS) throw new Error("миграция схемы недавно сорвалась — пауза");
  if (!starsReadyPromise) {
    starsReadyPromise = (async () => {
      const p = await ddlPool();
      await p.request().batch(SCHEMA_STARS);
      starsReady = true;
    })().catch((e) => { starsReadyPromise = null; starsFailedAt = Date.now(); throw e; });
  }
  await starsReadyPromise;
}

async function starsBalance(uid) {
  const pool = await getPool();
  await ensureStars();
  const r = await pool.request().input("id", sql.BigInt, Number(uid))
    .query("SELECT stars_balance, (SELECT COUNT(*) FROM dbo.reveals WHERE user_id = @id) AS reveals FROM dbo.users WHERE id = @id");
  return r.recordset[0] ? { balance: Number(r.recordset[0].stars_balance) || 0, reveals: Number(r.recordset[0].reveals) || 0 } : { balance: 0, reveals: 0 };
}

// Зачислить оплату. Телеграм может доставить successful_payment повторно —
// второй раз по тому же charge id ничего не делаем.
async function starsCredit(uid, stars, chargeId, payload) {
  const pool = await getPool();
  await ensureStars();
  const r = await pool.request()
    .input("id", sql.BigInt, Number(uid)).input("s", sql.Int, Number(stars) || 0)
    .input("c", sql.NVarChar(128), String(chargeId).slice(0, 128)).input("p", sql.NVarChar(100), payload ? String(payload).slice(0, 100) : null)
    .query(`
      IF NOT EXISTS (SELECT 1 FROM dbo.star_payments WHERE charge_id = @c)
      BEGIN
        INSERT INTO dbo.star_payments (charge_id, user_id, stars, payload) VALUES (@c, @id, @s, @p);
        UPDATE dbo.users SET stars_balance = stars_balance + @s WHERE id = @id;
        SELECT 1 AS credited, stars_balance AS balance FROM dbo.users WHERE id = @id;
      END
      ELSE SELECT 0 AS credited, stars_balance AS balance FROM dbo.users WHERE id = @id`);
  const row = r.recordset[0] || {};
  return { credited: !!row.credited, balance: Number(row.balance) || 0 };
}

async function revealGet(uid, listingId) {
  const pool = await getPool();
  await ensureStars();
  const r = await pool.request().input("id", sql.BigInt, Number(uid)).input("l", sql.BigInt, Number(listingId))
    .query("SELECT id, owner_id, deal, stars, at FROM dbo.reveals WHERE user_id = @id AND listing_id = @l");
  return r.recordset[0] || null;
}

// Списать звёзды и записать открытие — одним запросом, чтобы два нажатия
// подряд не списали дважды. already — уже открывал; ok=false — не хватает.
async function revealBuy(uid, listingId, ownerId, deal, stars) {
  const pool = await getPool();
  await ensureStars();
  const r = await pool.request()
    .input("id", sql.BigInt, Number(uid)).input("l", sql.BigInt, Number(listingId))
    .input("o", sql.BigInt, ownerId == null ? null : Number(ownerId)).input("d", sql.NVarChar(10), deal || null)
    .input("s", sql.Int, Number(stars) || 0)
    .query(`
      IF EXISTS (SELECT 1 FROM dbo.reveals WHERE user_id = @id AND listing_id = @l)
        SELECT 'already' AS res, stars_balance AS balance FROM dbo.users WHERE id = @id;
      ELSE
      BEGIN
        UPDATE dbo.users SET stars_balance = stars_balance - @s WHERE id = @id AND stars_balance >= @s;
        IF @@ROWCOUNT = 1
        BEGIN
          INSERT INTO dbo.reveals (user_id, listing_id, owner_id, deal, stars) VALUES (@id, @l, @o, @d, @s);
          SELECT 'ok' AS res, stars_balance AS balance FROM dbo.users WHERE id = @id;
        END
        ELSE SELECT 'short' AS res, stars_balance AS balance FROM dbo.users WHERE id = @id;
      END`);
  const row = r.recordset[0] || { res: "short", balance: 0 };
  return { ok: row.res === "ok", already: row.res === "already", balance: Number(row.balance) || 0 };
}

// Возврат по charge id (админ): отмечаем и снимаем звёзды с баланса, если
// они ещё там; сам возврат делает Telegram по refundStarPayment.
async function starsRefundMark(chargeId) {
  const pool = await getPool();
  await ensureStars();
  const r = await pool.request().input("c", sql.NVarChar(128), String(chargeId).slice(0, 128)).query(`
    UPDATE dbo.star_payments SET refunded_at = SYSUTCDATETIME() OUTPUT INSERTED.user_id, INSERTED.stars
    WHERE charge_id = @c AND refunded_at IS NULL`);
  const row = r.recordset[0];
  if (!row) return null;
  await pool.request().input("id", sql.BigInt, Number(row.user_id)).input("s", sql.Int, Number(row.stars))
    .query("UPDATE dbo.users SET stars_balance = CASE WHEN stars_balance >= @s THEN stars_balance - @s ELSE 0 END WHERE id = @id");
  return { userId: String(row.user_id), stars: Number(row.stars) };
}

// История поиска пользователя для бота: по одному объявлению на строку
// (последний запрос по нему), с заголовком из krisha_list и отметкой, был ли
// контакт открыт.
async function botHistory(uid, limit) {
  const pool = await getPool();
  await ensureStars();
  const r = await pool.request().input("id", sql.BigInt, Number(uid)).input("n", sql.Int, Math.min(50, Math.max(1, Number(limit) || 10)))
    .query(`
      SELECT TOP (@n) r.krisha_id, MAX(r.at) AS at, MAX(CAST(ISNULL(r.found, 0) AS INT)) AS found,
        l.title, l.price, l.deal, l.storage,
        CASE WHEN EXISTS (SELECT 1 FROM dbo.reveals v WHERE v.user_id = @id AND v.listing_id = r.krisha_id) THEN 1 ELSE 0 END AS revealed
      FROM dbo.bot_requests r
      LEFT JOIN dbo.krisha_list l ON l.id = r.krisha_id
      WHERE r.user_id = @id AND r.kind = 'search' AND r.krisha_id IS NOT NULL
      GROUP BY r.krisha_id, l.title, l.price, l.deal, l.storage
      ORDER BY MAX(r.at) DESC`);
  return r.recordset.map((x) => ({ id: String(x.krisha_id), at: x.at, found: !!x.found, revealed: !!x.revealed,
    title: x.title, price: x.price == null ? null : Number(x.price), deal: x.deal, storage: x.storage }));
}

// Сводка бота за период для страницы /api/krisha/bot: люди, запросы,
// находки и причины промахов, открытия и выручка в звёздах, по дням,
// последние запросы. Сутки — по Алматы (UTC+5).
async function botFunnel(days) {
  const pool = await getPool();
  await ensureStars();
  const n = Math.min(90, Math.max(1, Number(days) || 7));
  const q = (sqlText) => pool.request().input("n", sql.Int, n).query(sqlText).then((r) => r.recordset);
  const since = "DATEADD(day, -@n, SYSUTCDATETIME())";
  const [tot] = await q(`
    SELECT
      (SELECT COUNT(*) FROM dbo.users) AS users_all,
      (SELECT COUNT(*) FROM dbo.users WHERE joined_at >= ${since}) AS users_new,
      (SELECT COUNT(*) FROM dbo.users WHERE last_seen_at >= ${since}) AS users_active,
      (SELECT COUNT(*) FROM dbo.bot_requests WHERE kind = 'search' AND at >= ${since}) AS searches,
      (SELECT COUNT(DISTINCT user_id) FROM dbo.bot_requests WHERE kind = 'search' AND at >= ${since}) AS searchers,
      (SELECT COUNT(*) FROM dbo.bot_requests WHERE kind = 'search' AND found = 1 AND at >= ${since}) AS found,
      (SELECT COUNT(DISTINCT krisha_id) FROM dbo.bot_requests WHERE kind = 'search' AND at >= ${since}) AS listings,
      (SELECT COUNT(*) FROM dbo.reveals WHERE at >= ${since}) AS reveals,
      (SELECT COUNT(DISTINCT user_id) FROM dbo.reveals WHERE at >= ${since}) AS buyers,
      (SELECT ISNULL(SUM(stars), 0) FROM dbo.reveals WHERE at >= ${since}) AS reveal_stars,
      (SELECT COUNT(*) FROM dbo.star_payments WHERE at >= ${since}) AS payments,
      (SELECT ISNULL(SUM(stars), 0) FROM dbo.star_payments WHERE at >= ${since}) AS paid_stars,
      (SELECT COUNT(*) FROM dbo.star_payments WHERE refunded_at IS NOT NULL AND refunded_at >= ${since}) AS refunds,
      (SELECT ISNULL(SUM(stars), 0) FROM dbo.star_payments WHERE refunded_at IS NOT NULL AND refunded_at >= ${since}) AS refund_stars,
      (SELECT ISNULL(SUM(stars_balance), 0) FROM dbo.users) AS balances`);
  const reasons = await q(`
    SELECT TOP (8) ISNULL(note, 'без причины') AS reason, COUNT(*) AS n
    FROM dbo.bot_requests WHERE kind = 'search' AND ISNULL(found, 0) = 0 AND at >= ${since}
    GROUP BY note ORDER BY n DESC`);
  const byDay = await q(`
    SELECT d.day,
      ISNULL(s.searches, 0) AS searches, ISNULL(s.found, 0) AS found, ISNULL(s.people, 0) AS people,
      ISNULL(r.reveals, 0) AS reveals, ISNULL(r.stars, 0) AS stars, ISNULL(u.new_users, 0) AS new_users
    FROM (SELECT DISTINCT CAST(DATEADD(hour, 5, at) AS date) AS day FROM dbo.bot_requests WHERE at >= ${since}
          UNION SELECT DISTINCT CAST(DATEADD(hour, 5, at) AS date) FROM dbo.reveals WHERE at >= ${since}
          UNION SELECT DISTINCT CAST(DATEADD(hour, 5, joined_at) AS date) FROM dbo.users WHERE joined_at >= ${since}) d
    LEFT JOIN (SELECT CAST(DATEADD(hour, 5, at) AS date) AS day, COUNT(*) AS searches, SUM(IIF(found = 1, 1, 0)) AS found, COUNT(DISTINCT user_id) AS people
               FROM dbo.bot_requests WHERE kind = 'search' AND at >= ${since} GROUP BY CAST(DATEADD(hour, 5, at) AS date)) s ON s.day = d.day
    LEFT JOIN (SELECT CAST(DATEADD(hour, 5, at) AS date) AS day, COUNT(*) AS reveals, SUM(stars) AS stars
               FROM dbo.reveals WHERE at >= ${since} GROUP BY CAST(DATEADD(hour, 5, at) AS date)) r ON r.day = d.day
    LEFT JOIN (SELECT CAST(DATEADD(hour, 5, joined_at) AS date) AS day, COUNT(*) AS new_users
               FROM dbo.users WHERE joined_at >= ${since} GROUP BY CAST(DATEADD(hour, 5, joined_at) AS date)) u ON u.day = d.day
    ORDER BY d.day DESC`);
  const recent = await q(`
    SELECT TOP (60) r.at, r.krisha_id, r.found, r.note, u.id AS user_id, u.username, u.first_name, u.last_name,
      l.title, l.price, l.deal, l.user_type,
      (SELECT TOP (1) v.stars FROM dbo.reveals v WHERE v.user_id = r.user_id AND v.listing_id = r.krisha_id) AS revealed_stars
    FROM dbo.bot_requests r
    LEFT JOIN dbo.users u ON u.id = r.user_id
    LEFT JOIN dbo.krisha_list l ON l.id = r.krisha_id
    WHERE r.kind = 'search' AND r.at >= ${since}
    ORDER BY r.at DESC`);
  const people = await q(`
    SELECT TOP (30) u.id, u.username, u.first_name, u.last_name, u.joined_at, u.last_seen_at, u.stars_balance,
      (SELECT COUNT(*) FROM dbo.bot_requests b WHERE b.user_id = u.id AND b.kind = 'search' AND b.at >= ${since}) AS searches,
      (SELECT COUNT(*) FROM dbo.reveals v WHERE v.user_id = u.id AND v.at >= ${since}) AS reveals,
      (SELECT ISNULL(SUM(stars), 0) FROM dbo.star_payments p WHERE p.user_id = u.id AND p.at >= ${since}) AS paid
    FROM dbo.users u WHERE u.last_seen_at >= ${since}
    ORDER BY u.last_seen_at DESC`);
  return { days: n, totals: tot, reasons: reasons, byDay: byDay, recent: recent, people: people };
}

// --- Заявки с лендинга подбора ипотеки (/ipoteka) -----------------------
const SCHEMA_MORTGAGE = `
IF OBJECT_ID('dbo.mortgage_leads', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.mortgage_leads (
    id        BIGINT IDENTITY(1,1) PRIMARY KEY,
    at        DATETIME2(0)  NOT NULL CONSTRAINT DF_mlead_at DEFAULT SYSUTCDATETIME(),
    name      NVARCHAR(80)  NULL,
    phone     NVARCHAR(20)  NOT NULL,
    via       NVARCHAR(16)  NULL,             -- whatsapp | telegram | call
    answers   NVARCHAR(MAX) NULL,             -- анкета целиком, JSON
    ok        NVARCHAR(400) NULL,             -- подходящие программы
    maybe     NVARCHAR(400) NULL,             -- «уточнить»
    best      NVARCHAR(40)  NULL,
    src       NVARCHAR(80)  NULL,
    campaign  NVARCHAR(80)  NULL,
    ref       NVARCHAR(300) NULL,
    ip        NVARCHAR(64)  NULL,
    status    NVARCHAR(20)  NULL,             -- new | contacted | approved | lost
    note      NVARCHAR(400) NULL
  );
  CREATE INDEX IX_mlead_at ON dbo.mortgage_leads (at DESC);
  CREATE INDEX IX_mlead_phone ON dbo.mortgage_leads (phone, at DESC);
END
`;
let mortgageReady = false, mortgageReadyPromise = null, mortgageFailedAt = 0;
async function ensureMortgage() {
  if (mortgageReady) return;
  if (mortgageFailedAt && Date.now() - mortgageFailedAt < DDL_RETRY_MS) throw new Error("миграция схемы недавно сорвалась — пауза");
  if (!mortgageReadyPromise) {
    mortgageReadyPromise = (async () => {
      const p = await ddlPool();
      await p.request().batch(SCHEMA_MORTGAGE);
      mortgageReady = true;
    })().catch((e) => { mortgageReadyPromise = null; mortgageFailedAt = Date.now(); throw e; });
  }
  await mortgageReadyPromise;
}
async function mortgageLeadAdd(x) {
  const pool = await getPool();
  await ensureMortgage();
  const s = (v, n) => (v == null || v === "" ? null : String(v).slice(0, n));
  const r = await pool.request()
    .input("name", sql.NVarChar(80), s(x.name, 80))
    .input("phone", sql.NVarChar(20), s(x.phone, 20))
    .input("via", sql.NVarChar(16), s(x.via, 16))
    .input("answers", sql.NVarChar(sql.MAX), x.answers ? JSON.stringify(x.answers).slice(0, 8000) : null)
    .input("ok", sql.NVarChar(400), s((x.ok || []).join(","), 400))
    .input("maybe", sql.NVarChar(400), s((x.maybe || []).join(","), 400))
    .input("best", sql.NVarChar(40), s(x.best, 40))
    .input("src", sql.NVarChar(80), s(x.src, 80))
    .input("campaign", sql.NVarChar(80), s(x.campaign, 80))
    .input("ref", sql.NVarChar(300), s(x.ref, 300))
    .input("ip", sql.NVarChar(64), s(x.ip, 64))
    .query(`INSERT INTO dbo.mortgage_leads (name, phone, via, answers, ok, maybe, best, src, campaign, ref, ip, status)
            OUTPUT INSERTED.id, INSERTED.at
            VALUES (@name, @phone, @via, @answers, @ok, @maybe, @best, @src, @campaign, @ref, @ip, 'new');
            SELECT COUNT(*) AS n FROM dbo.mortgage_leads WHERE phone = @phone;`);
  const row = (r.recordsets && r.recordsets[0] && r.recordsets[0][0]) || {};
  const cnt = (r.recordsets && r.recordsets[1] && r.recordsets[1][0]) || {};
  return { id: row.id == null ? null : String(row.id), at: row.at, sameCount: Number(cnt.n) || 1 };
}
// Поиск портала ипотеки: живые объявления хозяев о продаже квартир в
// Алматы и Астане, как поиск на порталах объявлений — город, комнаты, цена,
// площадь, новостройка или вторичка, сортировка, страницы. Идёт по индексу
// IX_klist_portal: сначала id нужной страницы, потом детали только для них.
// Номеров и имён не отдаём.
const PORTAL_SORT = { new: "first_seen DESC", cheap: "price ASC", exp: "price DESC", area: "area DESC" };
async function portalSearch(f) {
  const pool = await getPool();
  await ensureList(pool);
  const cities = ["almaty", "astana"].includes(f.city) ? [f.city] : ["almaty", "astana"];
  const rooms = String(f.rooms || "").split(",").map(Number).filter((x) => x >= 1 && x <= 4);
  const n = Math.min(48, Math.max(1, Number(f.limit) || 24));
  const off = Math.max(0, Math.min(5000, Number(f.offset) || 0));
  const order = PORTAL_SORT[f.sort] || PORTAL_SORT.new;
  const req = () => {
    const r = pool.request()
      .input("pmin", sql.BigInt, Math.max(3000000, Number(f.pmin) || 0))
      .input("pmax", sql.BigInt, Number(f.pmax) || 2000000000)
      .input("amin", sql.Float, Number(f.amin) || 0)
      .input("amax", sql.Float, Number(f.amax) || 100000)
      .input("off", sql.Int, off).input("n", sql.Int, n);
    cities.forEach((c, i) => r.input("c" + i, sql.NVarChar(40), c));
    return r;
  };
  const roomCond = rooms.length ? "AND (" + rooms.map((x) => (x === 4 ? "rooms >= 4" : "rooms = " + x)).join(" OR ") + ")" : "";
  const typeCond = f.type === "new" ? "AND complex_id IS NOT NULL" : (f.type === "secondary" ? "AND complex_id IS NULL" : "");
  const where = `user_type = 'owner' AND deal = 'sale' AND prop = 'flat' AND storage = 'live'
      AND city IN (${cities.map((_, i) => "@c" + i).join(",")})
      AND price BETWEEN @pmin AND @pmax AND area BETWEEN @amin AND @amax ${roomCond} ${typeCond}
      AND price >= area * 150000 AND area >= 20`; // дешевле 150 тыс/м² — опечатка в цене или рассрочка, не показываем
  const ids = String(f.ids || "").split(",").map((x) => x.replace(/\D/g, "")).filter(Boolean).slice(0, 48);
  if (ids.length) {
    const rows = (await pool.request().query(`
      SELECT id, city, rooms, area, floor, floors, price, addr, complex_id, photos_c, photos_json
      FROM dbo.krisha_list WHERE id IN (${ids.join(",")}) AND user_type = 'owner' AND deal = 'sale' AND prop = 'flat'`)).recordset;
    const byId = {}; rows.forEach((x) => { byId[String(x.id)] = x; });
    return { total: rows.length, offset: 0, listings: ids.map((i) => byId[i]).filter(Boolean).map(portalRow) };
  }
  // Точки для карты: только координаты и цена, до 5000 — дальше карта
  // всё равно рисует кластеры, а ответ остаётся лёгким.
  if (f.points) {
    const pts = (await req().query(`
      SELECT TOP (5000) id, lat, lon, price FROM dbo.krisha_list
      WHERE ${where} AND lat IS NOT NULL AND lon IS NOT NULL
        -- Координаты вне города — ошибка в объявлении, на карте не показываем.
        AND ((city = 'almaty' AND lat BETWEEN 43.0 AND 43.5 AND lon BETWEEN 76.6 AND 77.3)
          OR (city = 'astana' AND lat BETWEEN 50.9 AND 51.4 AND lon BETWEEN 71.1 AND 71.8))
      ORDER BY first_seen DESC OPTION (RECOMPILE)`)).recordset;
    return { points: pts.map((x) => [String(x.id), Math.round(x.lat * 1e5) / 1e5, Math.round(x.lon * 1e5) / 1e5, Number(x.price)]) };
  }
  const total = (await req().query(`SELECT COUNT(*) AS n FROM dbo.krisha_list WHERE ${where} OPTION (RECOMPILE)`)).recordset[0].n;
  const rows = (await req().query(`
    WITH pg AS (
      SELECT id, ROW_NUMBER() OVER (ORDER BY ${order}, id DESC) AS rn FROM dbo.krisha_list WHERE ${where}
      ORDER BY ${order}, id DESC OFFSET @off ROWS FETCH NEXT @n ROWS ONLY)
    SELECT l.id, l.city, l.rooms, l.area, l.floor, l.floors, l.price, l.addr, l.complex_id, l.photos_c, l.photos_json
    FROM pg JOIN dbo.krisha_list l ON l.id = pg.id ORDER BY pg.rn
    OPTION (RECOMPILE)`)).recordset;
  return { total: total, offset: off, listings: rows.map(portalRow) };
}
function portalRow(x) {
  return { id: String(x.id), city: x.city, rooms: x.rooms, area: x.area == null ? null : Number(x.area), floor: x.floor, floors: x.floors,
    price: Number(x.price), addr: x.addr || null, isNew: x.complex_id != null, photos: listPhotoUrls(x.photos_c, x.photos_json).slice(0, 6) };
}

// --- Instagram: аккаунты по городам, посты-карусели, выдача номеров -------
// insta_accounts — токен и настройки автопостинга аккаунта города;
// insta_posts — что и когда опубликовали (квартира не повторяется);
// insta_dms — кому отдали номер по «+» под постом.
const SCHEMA_INSTA = `
IF OBJECT_ID('dbo.insta_accounts', 'U') IS NULL
  CREATE TABLE dbo.insta_accounts (
    acc        NVARCHAR(20)  NOT NULL PRIMARY KEY,   -- almaty | astana
    ig_user_id NVARCHAR(40)  NULL,
    username   NVARCHAR(60)  NULL,
    token      NVARCHAR(800) NULL,
    token_exp  DATETIME2(0)  NULL,
    auto       BIT           NOT NULL CONSTRAINT DF_iacc_auto DEFAULT 0,
    per_day    INT           NOT NULL CONSTRAINT DF_iacc_pd DEFAULT 4,
    updated_at DATETIME2(0)  NOT NULL CONSTRAINT DF_iacc_upd DEFAULT SYSUTCDATETIME()
  );
IF OBJECT_ID('dbo.insta_posts', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.insta_posts (
    post_id      INT IDENTITY(1,1) PRIMARY KEY,
    acc          NVARCHAR(20)   NOT NULL,
    listing_id   BIGINT         NOT NULL,
    status       NVARCHAR(16)   NOT NULL,          -- published | failed
    reason       NVARCHAR(40)   NULL,              -- below | drop
    media_id     NVARCHAR(40)   NULL,
    permalink    NVARCHAR(300)  NULL,
    caption      NVARCHAR(2200) NULL,
    error        NVARCHAR(500)  NULL,
    created_at   DATETIME2(0)   NOT NULL CONSTRAINT DF_ipost_at DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_ipost_acc ON dbo.insta_posts (acc, created_at DESC);
  CREATE INDEX IX_ipost_listing ON dbo.insta_posts (listing_id);
END
IF OBJECT_ID('dbo.krisha_list_text', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.krisha_list_text (
    id           BIGINT         NOT NULL PRIMARY KEY,
    descr        NVARCHAR(3000) NULL,
    params       NVARCHAR(1500) NULL,
    mortgage     NVARCHAR(8)    NULL,    -- yes | no | NULL (не сказано)
    mortgage_why NVARCHAR(80)   NULL,
    programs     NVARCHAR(120)  NULL,
    quote        NVARCHAR(160)  NULL,
    at           DATETIME2(0)   NOT NULL CONSTRAINT DF_kltext_at DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_kltext_mortgage ON dbo.krisha_list_text (mortgage, at DESC);
END
-- Кандидаты «можно в ипотеку» из поиска (server.js INSTA_SWEEP_Q: не в залоге, дом с 1980, не общежитие, слово «ипотека» в описании):
-- обход раз в несколько часов обновляет seen_at; давно не виденные — флаг сняли или объявление ушло.
IF OBJECT_ID('dbo.krisha_mortgage', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.krisha_mortgage (
    id       BIGINT        NOT NULL PRIMARY KEY,
    city     NVARCHAR(40)  NULL,
    first_at DATETIME2(0)  NOT NULL CONSTRAINT DF_kmort_first DEFAULT SYSUTCDATETIME(),
    seen_at  DATETIME2(0)  NOT NULL CONSTRAINT DF_kmort_seen DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_kmort_seen ON dbo.krisha_mortgage (seen_at DESC);
END
-- Оценка фото объявления (scripts/photo-score.js): общий балл, «не публиковать»,
-- порядок лучших фото. Считаем один раз на квартиру — это платный вызов модели.
IF OBJECT_ID('dbo.insta_photo_scores', 'U') IS NULL
  CREATE TABLE dbo.insta_photo_scores (
    listing_id BIGINT        NOT NULL PRIMARY KEY,
    overall    DECIMAL(4,1)  NOT NULL,
    reject     BIT           NOT NULL,
    reason     NVARCHAR(200) NULL,
    best       NVARCHAR(200) NULL,   -- JSON: индексы фото от лучшего
    at         DATETIME2(0)  NOT NULL CONSTRAINT DF_iphs_at DEFAULT SYSUTCDATETIME()
  );
-- «Что рядом» с домом (scripts/places.js, OpenStreetMap) — фраза для поста.
IF OBJECT_ID('dbo.insta_places', 'U') IS NULL
  CREATE TABLE dbo.insta_places (
    listing_id BIGINT        NOT NULL PRIMARY KEY,
    text       NVARCHAR(120) NULL,   -- NULL: рядом ничего не нашлось
    facts      NVARCHAR(200) NULL,
    at         DATETIME2(0)  NOT NULL CONSTRAINT DF_iplc_at DEFAULT SYSUTCDATETIME()
  );
-- Короткие факты о районе для фото карусели (JSON-массив строк): «Метро
-- «Алатау» — 12 мин пешком», «6 школ рядом, ближайшая — 7 мин». NULL у старых
-- строк — их пересчитываем при следующем подборе.
IF COL_LENGTH('dbo.insta_places', 'chips') IS NULL ALTER TABLE dbo.insta_places ADD chips NVARCHAR(600) NULL;
-- Факты из карточки объявления для фото карусели (scripts/card-facts.js):
-- JSON { params: [...], price: "…", desc: [...] }. Снимаем один раз на квартиру.
IF OBJECT_ID('dbo.insta_card_facts', 'U') IS NULL
  CREATE TABLE dbo.insta_card_facts (
    listing_id BIGINT         NOT NULL PRIMARY KEY,
    facts      NVARCHAR(2000) NOT NULL,
    at         DATETIME2(0)   NOT NULL CONSTRAINT DF_icf_at DEFAULT SYSUTCDATETIME()
  );
-- Ручные объявления для Instagram: квартиры не с Крыши (хозяин прислал сам),
-- пост публикуется вручную. id — с 9e12, чтобы не пересечься с номерами Крыши;
-- в krisha_list их не кладём — там их подхватили бы бот, поиск и обход.
-- data — JSON с параметрами (rooms, area, floor, floors, price, addr, lat, lon).
IF OBJECT_ID('dbo.insta_manual', 'U') IS NULL
  CREATE TABLE dbo.insta_manual (
    id         BIGINT IDENTITY(9000000000001, 1) PRIMARY KEY,
    acc        NVARCHAR(20)  NOT NULL,
    phones     NVARCHAR(300) NOT NULL,   -- только цифры, через запятую: 7XXXXXXXXXX
    data       NVARCHAR(MAX) NOT NULL,
    created_at DATETIME2(0)  NOT NULL CONSTRAINT DF_imanual_at DEFAULT SYSUTCDATETIME()
  );
-- Фото ручных объявлений — в базе, а не на диске: их видят и прод, и
-- локальный сервер. n — порядок в карусели, 0 — обложка.
IF OBJECT_ID('dbo.insta_manual_photos', 'U') IS NULL
  CREATE TABLE dbo.insta_manual_photos (
    listing_id BIGINT         NOT NULL,
    n          INT            NOT NULL,
    img        VARBINARY(MAX) NOT NULL,
    CONSTRAINT PK_imanual_photos PRIMARY KEY (listing_id, n)
  );
-- События вебхука Instagram о комментариях: один комментарий — одна строка
-- (comment_id — ключ), поэтому повтор события от Instagram не даёт второй
-- ответ. status: seen (записали, отвечать выключено) | replied | skipped | error.
IF OBJECT_ID('dbo.insta_comment_events', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.insta_comment_events (
    comment_id NVARCHAR(40)  NOT NULL PRIMARY KEY,
    acc        NVARCHAR(20)  NULL,
    media_id   NVARCHAR(40)  NULL,
    username   NVARCHAR(60)  NULL,
    text       NVARCHAR(300) NULL,
    listing_id BIGINT        NULL,
    status     NVARCHAR(16)  NOT NULL,
    note       NVARCHAR(300) NULL,
    at         DATETIME2(0)  NOT NULL CONSTRAINT DF_ice_at DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_ice_at ON dbo.insta_comment_events (at DESC);
END
-- Сырые события вебхука Instagram (последние 200) — чтобы видеть, что
-- именно присылает Instagram, когда что-то не сработало.
IF OBJECT_ID('dbo.insta_hook_log', 'U') IS NULL
  CREATE TABLE dbo.insta_hook_log (
    id   INT IDENTITY(1,1) PRIMARY KEY,
    at   DATETIME2(0)   NOT NULL CONSTRAINT DF_ihl_at DEFAULT SYSUTCDATETIME(),
    sig  BIT            NOT NULL,
    body NVARCHAR(4000) NULL
  );
-- igsid — id автора комментария в переписке с нами (из ответа на приватный
-- ответ): по нему нажатие «Получить номер» связываем с комментарием.
IF COL_LENGTH('dbo.insta_comment_events', 'igsid') IS NULL ALTER TABLE dbo.insta_comment_events ADD igsid NVARCHAR(40) NULL;
-- Нажал «Получить номер», но не подписан: когда (tap_at) и напомнили ли (reminded).
IF COL_LENGTH('dbo.insta_comment_events', 'tap_at') IS NULL ALTER TABLE dbo.insta_comment_events ADD tap_at DATETIME2(0) NULL;
IF COL_LENGTH('dbo.insta_comment_events', 'reminded') IS NULL ALTER TABLE dbo.insta_comment_events ADD reminded BIT NULL;
-- Reels к посту: ролик той же квартиры — свой media_id; «+» под ним ищет пост по нему.
IF COL_LENGTH('dbo.insta_posts', 'reel_media_id') IS NULL ALTER TABLE dbo.insta_posts ADD reel_media_id NVARCHAR(40) NULL;
IF COL_LENGTH('dbo.insta_posts', 'reel_permalink') IS NULL ALTER TABLE dbo.insta_posts ADD reel_permalink NVARCHAR(300) NULL;
-- Казахская пара ролика (insta.reel_kk=1): свой media_id, «+» под ним — тот же пост.
IF COL_LENGTH('dbo.insta_posts', 'reel_kk_media_id') IS NULL ALTER TABLE dbo.insta_posts ADD reel_kk_media_id NVARCHAR(40) NULL;
IF COL_LENGTH('dbo.insta_posts', 'reel_kk_permalink') IS NULL ALTER TABLE dbo.insta_posts ADD reel_kk_permalink NVARCHAR(300) NULL;
-- Подборка: один пост — несколько квартир. n — номер квартиры в подборке
-- (как «3/7» на слайде); «+3» под постом — номер хозяина квартиры № 3.
-- Заявки на бесплатную консультацию из Instagram: комментарий «консультация»
-- (или «+» под постом-приманкой) → директ → подписка → номер телефона.
IF OBJECT_ID('dbo.insta_consult_leads', 'U') IS NULL
  CREATE TABLE dbo.insta_consult_leads (
    id         INT IDENTITY(1,1) PRIMARY KEY,
    acc        NVARCHAR(20)  NULL,
    igsid      NVARCHAR(40)  NULL,
    username   NVARCHAR(60)  NULL,
    comment_id NVARCHAR(40)  NULL,
    media_id   NVARCHAR(40)  NULL,
    phone      NVARCHAR(40)  NULL,
    text       NVARCHAR(300) NULL,
    status     NVARCHAR(16)  NOT NULL DEFAULT 'asked', -- asked | wait_phone | done
    created_at DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    phone_at   DATETIME2(0)  NULL
  );
IF OBJECT_ID('dbo.insta_post_items', 'U') IS NULL
  CREATE TABLE dbo.insta_post_items (
    post_id    INT    NOT NULL,
    n          INT    NOT NULL,
    listing_id BIGINT NOT NULL,
    CONSTRAINT PK_insta_post_items PRIMARY KEY (post_id, n)
  );
-- Настройки, которые правят со страниц (промпты и т. п.): ключ → значение.
IF OBJECT_ID('dbo.app_config', 'U') IS NULL
  CREATE TABLE dbo.app_config (
    k          NVARCHAR(100) NOT NULL PRIMARY KEY,
    v          NVARCHAR(MAX) NULL,
    updated_at DATETIME2(0)  NOT NULL CONSTRAINT DF_appcfg_at DEFAULT SYSUTCDATETIME()
  );
-- Район отметки «ипотека» — раздел Крыши, из которого её сняли (almaty-medeuskij…).
IF COL_LENGTH('dbo.krisha_mortgage', 'district') IS NULL ALTER TABLE dbo.krisha_mortgage ADD district NVARCHAR(40) NULL;
IF OBJECT_ID('dbo.insta_dms', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.insta_dms (
    id         INT IDENTITY(1,1) PRIMARY KEY,
    at         DATETIME2(0)  NOT NULL CONSTRAINT DF_idm_at DEFAULT SYSUTCDATETIME(),
    acc        NVARCHAR(20)  NULL,
    username   NVARCHAR(60)  NULL,
    listing_id BIGINT        NULL,
    media_id   NVARCHAR(40)  NULL,
    found      BIT           NOT NULL
  );
  CREATE INDEX IX_idm_at ON dbo.insta_dms (at DESC);
END
`;
let instaReady = false, instaReadyPromise = null, instaFailedAt = 0;
async function ensureInsta() {
  if (instaReady) return;
  if (instaFailedAt && Date.now() - instaFailedAt < DDL_RETRY_MS) throw new Error("миграция схемы недавно сорвалась — пауза");
  if (!instaReadyPromise) {
    instaReadyPromise = (async () => {
      const p = await ddlPool();
      await p.request().batch(SCHEMA_INSTA);
      instaReady = true;
    })().catch((e) => { instaReadyPromise = null; instaFailedAt = Date.now(); throw e; });
  }
  await instaReadyPromise;
}

// Текст карточки: описание хозяина и параметры. Их присылает плагин номеров
// вместе с номером — он и так открывает карточку, а сервер Крыша не пускает.
// Отдельная таблица, чтобы не раздувать krisha_list. mortgage — вывод из
// текста (scripts/mortgage-text.js): yes | no | NULL, why — на чём решили,
// programs — названные программы, quote — фраза хозяина про ипотеку.
// Сохранённые описание и параметры объявления (для проверок перед постом).
async function listTextGet(id) {
  const pool = await getPool();
  const r = (await pool.request().input("id", sql.BigInt, Number(id) || 0).query("SELECT descr, params FROM dbo.krisha_list_text WHERE id = @id")).recordset[0];
  return r || null;
}
async function listTextSave(id, desc, params) {
  const pool = await getPool();
  await ensureInsta();
  const c = require("./mortgage-text.js").classify(desc, params);
  await pool.request()
    .input("id", sql.BigInt, Number(id))
    .input("d", sql.NVarChar(3000), desc ? String(desc).slice(0, 3000) : null)
    .input("p", sql.NVarChar(1500), params ? String(params).slice(0, 1500) : null)
    .input("m", sql.NVarChar(8), c.mortgage)
    .input("why", sql.NVarChar(80), c.why ? String(c.why).slice(0, 80) : null)
    .input("pr", sql.NVarChar(120), c.programs.length ? c.programs.join(",").slice(0, 120) : null)
    .input("q", sql.NVarChar(160), c.quote ? String(c.quote).slice(0, 160) : null)
    .query(`
      UPDATE dbo.krisha_list_text SET descr = @d, params = @p, mortgage = @m, mortgage_why = @why, programs = @pr, quote = @q, at = SYSUTCDATETIME() WHERE id = @id;
      IF @@ROWCOUNT = 0 INSERT INTO dbo.krisha_list_text (id, descr, params, mortgage, mortgage_why, programs, quote) VALUES (@id, @d, @p, @m, @why, @pr, @q);`);
  return c;
}
// Отметить объявления, найденные с фильтром «ипотека»: новые добавить, старым обновить seen_at.
async function mortgageFlagSave(ids, city, district) {
  const pool = await getPool();
  await ensureInsta();
  const list = [...new Set((ids || []).map((x) => Number(x)).filter((x) => Number.isSafeInteger(x) && x > 0))];
  for (let i = 0; i < list.length; i += 400) {
    const chunk = list.slice(i, i + 400);
    await pool.request().input("city", sql.NVarChar(40), city).input("d", sql.NVarChar(40), district || null).query(`
      MERGE dbo.krisha_mortgage AS t
      USING (VALUES ${chunk.map((x) => "(" + x + ")").join(",")}) AS s(id) ON t.id = s.id
      WHEN MATCHED THEN UPDATE SET seen_at = SYSUTCDATETIME(), city = @city, district = COALESCE(@d, t.district)
      WHEN NOT MATCHED THEN INSERT (id, city, district) VALUES (s.id, @city, @d);`);
  }
  return list.length;
}
async function mortgageFlagsReset() {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().query("DELETE FROM dbo.krisha_mortgage");
}
async function mortgageFlagStats() {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().query(`
    SELECT city, COUNT(*) AS n, SUM(CASE WHEN first_at >= DATEADD(day, -1, SYSUTCDATETIME()) THEN 1 ELSE 0 END) AS day, MAX(seen_at) AS last_at
    FROM dbo.krisha_mortgage WHERE seen_at >= DATEADD(day, -2, SYSUTCDATETIME()) GROUP BY city`)).recordset;
}
async function listTextStats() {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().query(`
    SELECT COUNT(*) AS total, SUM(CASE WHEN mortgage = 'yes' THEN 1 ELSE 0 END) AS yes, SUM(CASE WHEN mortgage = 'no' THEN 1 ELSE 0 END) AS no,
           SUM(CASE WHEN at >= DATEADD(day, -1, SYSUTCDATETIME()) THEN 1 ELSE 0 END) AS day
    FROM dbo.krisha_list_text`)).recordset[0];
}

// Кандидаты в посты: живые квартиры хозяев на продажу с номером и 5+ фото,
// которые можно купить в ипотеку — хозяин отметил это в объявлении (фильтр
// Крыши, dbo.krisha_mortgage) или написал в описании (listTextSave; «нет» в
// тексте перевешивает отметку), за последние 10 дней, свежие первыми. Ещё не публиковались и не пропущены;
// удалённые из Instagram (status deleted) — сразу; упавшие при публикации возвращаются через час (иначе автопостинг долбил бы
// одну и ту же, а разовый сбой Instagram выкидывал бы квартиру насовсем). Номера, которые
// висят на 3+ живых объявлениях, отсеиваем: это посредник под видом хозяина.
// Средняя цена метра по ЖК и комнатам среди живых квартир хозяев — для
// «дешевле соседей по ЖК». Считать дорого (весь город), поэтому раз в 6 часов.
const peersCache = {};
async function complexPeers(city) {
  const hit = peersCache[city];
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.map;
  const pool = await getPool();
  const rows = (await pool.request().input("city", sql.NVarChar(40), city).query(`
    SELECT complex_id, rooms, COUNT(*) AS n, AVG(CAST(price AS FLOAT) / area) AS ppm
    FROM dbo.krisha_list
    WHERE user_type = 'owner' AND deal = 'sale' AND prop = 'flat' AND storage = 'live' AND city = @city
      AND complex_id IS NOT NULL AND area >= 20 AND price >= area * 150000
    GROUP BY complex_id, rooms HAVING COUNT(*) >= 5 OPTION (RECOMPILE)`)).recordset;
  const map = {};
  rows.forEach((r) => { map[r.complex_id + ":" + r.rooms] = { n: r.n, ppm: Number(r.ppm) }; });
  // Для вторички без ЖК — соседи по клетке ~1 км (координаты до сотых) с теми
  // же комнатами, минимум 8 квартир.
  const grid = (await pool.request().input("city", sql.NVarChar(40), city).query(`
    SELECT ROUND(lat, 2) AS la, ROUND(lon, 2) AS lo, rooms, COUNT(*) AS n, AVG(CAST(price AS FLOAT) / area) AS ppm
    FROM dbo.krisha_list
    WHERE user_type = 'owner' AND deal = 'sale' AND prop = 'flat' AND storage = 'live' AND city = @city
      AND lat IS NOT NULL AND lon IS NOT NULL AND area >= 20 AND price >= area * 150000
    GROUP BY ROUND(lat, 2), ROUND(lon, 2), rooms HAVING COUNT(*) >= 8 OPTION (RECOMPILE)`)).recordset;
  grid.forEach((r) => { map["g:" + Number(r.la).toFixed(2) + ":" + Number(r.lo).toFixed(2) + ":" + r.rooms] = { n: r.n, ppm: Number(r.ppm) }; });
  peersCache[city] = { at: Date.now(), map: map };
  return map;
}

// Балл кандидата: чем выше, тем больше шансов собрать «+». Доступная цена —
// главное (в ипотеку берут массовые 1–2-комнатные), дальше «дешевле соседей
// по ЖК», фото, свежесть, названная программа, понятный адрес. Возвращает
// балл и причины — их видно на странице кандидатов.
const INSTA_PRICE_CAP = { almaty: 40e6, astana: 30e6 };
function instaScore(x, city, peers) {
  const why = [];
  let s = 0;
  const add = (pts, text) => { pts = Math.round(pts); if (pts) { s += pts; why.push(text + " " + (pts > 0 ? "+" : "") + pts); } };
  const cap = INSTA_PRICE_CAP[city] || 40e6, price = Number(x.price);
  const mln = (v) => (Math.round(v / 1e5) / 10).toString().replace(".", ",") + " млн";
  if (price <= cap) add(25 + 15 * (1 - price / cap), mln(price) + " — массовый сегмент");
  else add(Math.max(-15, 25 - 50 * (price / cap - 1)), mln(price) + " — дороже " + mln(cap));
  if (x.rooms === 1 || x.rooms === 2) add(10, x.rooms + "-комн");
  else if (x.rooms === 3) add(5, "3-комн");
  // Соседи: тот же ЖК, а если его нет или мало соседей — квартиры с теми же
  // комнатами в радиусе ~1 км.
  const pc = x.complex_id != null && peers[x.complex_id + ":" + x.rooms];
  const pg = x.lat != null && x.lon != null && peers["g:" + Number(x.lat).toFixed(2) + ":" + Number(x.lon).toFixed(2) + ":" + x.rooms];
  const p = pc || pg;
  const where = pc ? "соседей по ЖК" : "похожих рядом";
  let below = null;
  if (p && x.area) {
    below = Math.round((1 - Number(x.price) / Number(x.area) / p.ppm) * 100);
    // Выгодно, но без «тухляка»: 3–10% дешевле соседей — находка (+6 и плашка
    // «ниже рынка»); 10–20% — без бонуса; дешевле на 20%+ обычно неспроста — минус.
    if (below >= 3 && below <= 10) add(6, "на " + below + "% дешевле " + where);
    else if (below > 20) add(-5, "на " + below + "% дешевле " + where + " — подозрительно");
    else if (below <= -15) add(-10, "на " + -below + "% дороже " + where);
  }
  add(Math.min(Number(x.photos) || 0, 12) / 12 * 10, (x.photos || 0) + " фото");
  const age = Math.floor((Date.now() - new Date(x.first_seen).getTime()) / 86400e3);
  add(Math.max(0, 10 - age), age <= 0 ? "сегодня" : age === 1 ? "вчера" : age + " дн. назад");
  if (x.programs) add(5, "программа: " + x.programs);
  const a = String(x.addr || "").split(" — ")[0];
  if (!/[А-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі]{3}/.test(a)) add(-5, "адрес без улицы");
  return { score: s, why: why, below: below != null && below >= 3 && below <= 10 ? below : null, belowWhere: pc ? "complex" : "near" };
}

// Балл премиума: больше фото, свежее, просторнее; цена не штрафуется.
function premiumScore(x) {
  const why = [];
  let s = 0;
  const add = (pts, text) => { pts = Math.round(pts); if (pts) { s += pts; why.push(text + " " + (pts > 0 ? "+" : "") + pts); } };
  add(Math.min(Number(x.photos) || 0, 20) / 20 * 20, (x.photos || 0) + " фото");
  const age = Math.floor((Date.now() - new Date(x.first_seen).getTime()) / 86400e3);
  add(Math.max(0, 15 - age), age <= 0 ? "сегодня" : age + " дн. назад");
  if (Number(x.area) >= 100) add(5, Math.round(x.area) + " м²");
  if (x.floor && x.floors && x.floor === x.floors) add(4, "последний этаж");
  const a = String(x.addr || "").split(" — ")[0];
  if (!/[А-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі]{3}/.test(a)) add(-5, "адрес без улицы");
  return { score: s, why: why, below: null, belowWhere: null };
}

// Центр города и радиус: в «центральный» район Крыша относит и далёкие
// посёлки (мкр Алатау/ИЯФ — Медеуский, ~20 км), их отсекаем по расстоянию.
const INSTA_CENTER = { almaty: { lat: 43.2383, lon: 76.9456, km: 12 }, astana: { lat: 51.128, lon: 71.43, km: 15 } };
// opts.premium — рубрика «Премиум от хозяина»: от insta.premium_min (100 млн),
// без условия «можно в ипотеку» (такие квартиры её обычно не предлагают),
// свежие за insta.premium_days (30 дней), в том же радиусе от центра.
async function instaCandidates(city, limit, districts, opts) {
  const premium = !!(opts && opts.premium);
  const pool = await getPool();
  await ensureList(pool);
  await ensureInsta();
  const n = Math.min(40, Math.max(1, Number(limit) || 12));
  // Соседи по ЖК нужны только для «ниже рынка» — премиуму не нужны.
  const peers = premium ? {} : await complexPeers(city).catch(() => ({}));
  const dl = (districts || []).map(String).filter(Boolean);
  const ctr = INSTA_CENTER[city] || null;
  // Свежесть — сколько дней назад квартира впервые попала в нашу базу
  // (app_config insta.fresh_days, по умолчанию 14). База собирается с 18.09.2026:
  // всё, что уже висело на Крыше, получило first_seen около этой даты.
  const fdCfg = await configGet(["insta.fresh_days"]).catch(() => ({}));
  const freshDays = Math.max(1, Math.min(90, Number(fdCfg["insta.fresh_days"]) || 14));
  const pCfg = premium ? await configGet(["insta.premium_min", "insta.premium_days"]).catch(() => ({})) : {};
  const pMin = Number(pCfg["insta.premium_min"]) || 100e6;
  const pDays = Math.max(1, Math.min(90, Number(pCfg["insta.premium_days"]) || 30));
  const rq = pool.request().input("city", sql.NVarChar(40), city).input("n", sql.Int, 400).input("fd", sql.Int, premium ? pDays : freshDays).input("pmin", sql.BigInt, pMin)
    .input("lat", sql.Float, ctr ? ctr.lat : null).input("lon", sql.Float, ctr ? ctr.lon : null).input("km", sql.Float, ctr ? ctr.km : null);
  dl.forEach((d, i) => rq.input("d" + i, sql.NVarChar(40), d));
  const rows = (await rq.query(`
    SELECT TOP (@n) c.id, c.rooms, c.area, c.price, c.complex_id, c.addr, c.phones, c.photos, c.photos_c, c.photos_json,
           c.floor, c.floors, c.first_seen, c.lat, c.lon, t.programs, t.quote
    FROM dbo.krisha_list c
    LEFT JOIN dbo.krisha_list_text t ON t.id = c.id
    WHERE ${premium ? "c.price >= @pmin AND c.photos >= 10" : `c.id IN (SELECT id FROM dbo.krisha_mortgage WHERE seen_at >= DATEADD(day, -2, SYSUTCDATETIME())
                     ${dl.length ? "AND district IN (" + dl.map((_, i) => "@d" + i).join(",") + ")" : ""})`}
      AND (@lat IS NULL OR (c.lat IS NOT NULL AND
           SQRT(POWER((c.lat - @lat) * 111.0, 2) + POWER((c.lon - @lon) * 111.0 * COS(RADIANS(@lat)), 2)) <= @km))
      -- Описание ещё не читали (t.id IS NULL) или хозяин явно за ипотеку; «нет» и
      -- молчание после проверки карточки — из кандидатов вон.
      ${premium ? "" : `AND (t.id IS NULL OR t.mortgage = 'yes')
      -- Дом старше 1980 года банки в залог не берут (mortgage-text.js MIN_YEAR);
      -- год тут — если квартира уже есть в базе объектов, иначе его проверит карточка.
      AND NOT EXISTS (SELECT 1 FROM dbo.krisha_flats kf WHERE kf.id = c.id AND kf.build_year < 1980)`}
      AND c.user_type = 'owner' AND c.deal = 'sale' AND c.prop = 'flat' AND c.storage = 'live' AND c.city = @city
      AND c.area >= 20 AND c.price >= c.area * 150000 AND c.phones IS NOT NULL AND c.photos >= 5
      AND c.first_seen >= DATEADD(day, -@fd, SYSUTCDATETIME())
      AND NOT EXISTS (SELECT 1 FROM dbo.insta_posts ip WHERE ip.listing_id = c.id
                      AND (ip.status NOT IN ('failed', 'deleted') OR (ip.status = 'failed' AND ip.created_at >= DATEADD(hour, -1, SYSUTCDATETIME()))))
    ORDER BY c.first_seen DESC`)).recordset;
  // Сначала балл, потом проверка номеров на посредника — только для верхушки:
  // поиск номера по базе дорогой, на 400 номерах он был бы полным сканом много раз.
  rows.forEach((x) => { x.sc = premium ? premiumScore(x) : instaScore(x, city, peers); });
  rows.sort((a, b) => b.sc.score - a.sc.score);
  const top = rows.slice(0, n * 3);
  const counts = await livePhoneCounts();
  const live = (num) => counts.get(String(num).replace(/\D/g, "")) || 0;
  return top
    .filter((x) => String(x.phones).split(",").every((num) => live(num) < 3))
    .slice(0, n)
    .map((x) => ({
      score: x.sc.score, why: x.sc.why, below: x.sc.below, belowWhere: x.sc.belowWhere, complexId: x.complex_id == null ? null : String(x.complex_id),
      lat: x.lat == null ? null : Number(x.lat), lon: x.lon == null ? null : Number(x.lon),
      id: String(x.id), city: city, rooms: x.rooms, area: x.area == null ? null : Number(x.area), floor: x.floor, floors: x.floors,
      price: Number(x.price), addr: x.addr || null, isNew: x.complex_id != null,
      mortgage: !premium, premium: premium, programs: x.programs ? String(x.programs).split(",") : [], quote: x.quote || null,
      photos: listPhotoUrls(x.photos_c, x.photos_json).map((u) => u.replace(/-560x350\.jpg$/, "-full.jpg")),
    }));
}

// Одна квартира для превью и выдачи номера — с номерами (только внутрь).
async function instaListing(id) {
  const pool = await getPool();
  await ensureList(pool);
  const x = (await pool.request().input("id", sql.BigInt, Number(id) || 0).query(`
    SELECT c.id, c.city, c.rooms, c.area, c.floor, c.floors, c.price, c.addr, c.complex_id, c.phones, c.storage, c.photos_c, c.photos_json, c.lat, c.lon,
           t.programs, t.quote,
           -- «Можно в ипотеку» — как в подборе кандидатов: квартира из поиска кандидатов (INSTA_SWEEP_Q)
           -- и хозяин в описании не отказывается. Без этого превью и пост
           -- квартиры, выпавшей из кэша кандидатов, выходили без ипотеки.
           CASE WHEN EXISTS (SELECT 1 FROM dbo.krisha_mortgage m WHERE m.id = c.id AND m.seen_at >= DATEADD(day, -2, SYSUTCDATETIME()))
                 AND (t.mortgage IS NULL OR t.mortgage <> 'no') THEN 1 ELSE 0 END AS mortgage
    FROM dbo.krisha_list c LEFT JOIN dbo.krisha_list_text t ON t.id = c.id
    WHERE c.id = @id AND c.user_type = 'owner' AND c.deal = 'sale' AND c.prop = 'flat'`)).recordset[0];
  if (!x) return instaManualListing(id);
  return { id: String(x.id), city: x.city, rooms: x.rooms, area: x.area == null ? null : Number(x.area), floor: x.floor, floors: x.floors,
    price: Number(x.price), addr: x.addr || null, isNew: x.complex_id != null, phones: x.phones || null, storage: x.storage,
    lat: x.lat == null ? null : Number(x.lat), lon: x.lon == null ? null : Number(x.lon),
    below: null, oldPrice: null,
    mortgage: !!x.mortgage, programs: x.programs ? String(x.programs).split(",") : [], quote: x.quote || null,
    photos: listPhotoUrls(x.photos_c, x.photos_json).map((u) => u.replace(/-560x350\.jpg$/, "-full.jpg")) };
}

// Ручное объявление (dbo.insta_manual) в том же виде, что instaListing.
async function instaManualListing(id) {
  const n = Number(id) || 0;
  if (n < 9000000000001) return null;
  const pool = await getPool();
  await ensureInsta();
  const r = (await pool.request().input("id", sql.BigInt, n).query("SELECT id, acc, phones, data FROM dbo.insta_manual WHERE id = @id")).recordset[0];
  if (!r) return null;
  let d = {};
  try { d = JSON.parse(r.data) || {}; } catch { /* пустые параметры */ }
  return { id: String(r.id), city: r.acc, rooms: d.rooms || null, area: d.area || null, floor: d.floor || null, floors: d.floors || null,
    price: Number(d.price) || 0, addr: d.addr || null, isNew: !!d.isNew, phones: r.phones, storage: "live",
    lat: d.lat == null ? null : Number(d.lat), lon: d.lon == null ? null : Number(d.lon),
    below: null, oldPrice: null, mortgage: !!d.mortgage, programs: d.programs || [], quote: d.quote || null, photos: [], manual: true, data: d };
}
async function instaManualAdd(acc, phones, data) {
  const pool = await getPool();
  await ensureInsta();
  const r = await pool.request().input("acc", sql.NVarChar(20), acc).input("ph", sql.NVarChar(300), phones).input("d", sql.NVarChar(sql.MAX), JSON.stringify(data))
    .query("INSERT INTO dbo.insta_manual (acc, phones, data) OUTPUT INSERTED.id VALUES (@acc, @ph, @d)");
  return String(r.recordset[0].id);
}
// Список ручных объявлений аккаунта для страницы «Свои объявления»: параметры,
// номер хозяина, сколько фото и последний пост по объявлению.
async function instaManualList(acc) {
  const pool = await getPool();
  await ensureInsta();
  const rows = (await pool.request().input("acc", sql.NVarChar(20), acc).query(`
    SELECT m.id, m.acc, m.phones, m.data, m.created_at,
           (SELECT COUNT(*) FROM dbo.insta_manual_photos ph WHERE ph.listing_id = m.id) AS photos,
           p.post_id, p.status, p.permalink, p.created_at AS post_at,
           (SELECT COUNT(*) FROM dbo.insta_dms d WHERE d.media_id = p.media_id AND d.found = 1) AS dms
    FROM dbo.insta_manual m
    OUTER APPLY (SELECT TOP 1 post_id, status, permalink, created_at, media_id FROM dbo.insta_posts ip
                 WHERE ip.listing_id = m.id AND ip.status <> 'failed' ORDER BY ip.created_at DESC) p
    WHERE m.acc = @acc ORDER BY m.created_at DESC`)).recordset;
  return rows.map((r) => { let d = {}; try { d = JSON.parse(r.data) || {}; } catch { /* пусто */ }
    return { id: String(r.id), acc: r.acc, phones: r.phones, data: d, created_at: r.created_at, photos: r.photos,
      post: r.post_id ? { code: r.post_id, status: r.status, permalink: r.permalink, at: r.post_at, dms: r.dms } : null }; });
}
async function instaManualUpdate(id, phones, data) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("id", sql.BigInt, Number(id)).input("ph", sql.NVarChar(300), phones).input("d", sql.NVarChar(sql.MAX), JSON.stringify(data))
    .query("UPDATE dbo.insta_manual SET phones = @ph, data = @d WHERE id = @id");
}
async function instaManualPhotosClear(id) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("id", sql.BigInt, Number(id)).query("DELETE FROM dbo.insta_manual_photos WHERE listing_id = @id");
}
async function instaManualPhotoSet(id, n, buf) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("id", sql.BigInt, Number(id)).input("n", sql.Int, Number(n)).input("img", sql.VarBinary(sql.MAX), buf)
    .query(`UPDATE dbo.insta_manual_photos SET img = @img WHERE listing_id = @id AND n = @n;
            IF @@ROWCOUNT = 0 INSERT INTO dbo.insta_manual_photos (listing_id, n, img) VALUES (@id, @n, @img);`);
}
// Фото по порядку (n); first — только обложка, для миниатюры в списке.
async function instaManualPhotos(id, first) {
  const pool = await getPool();
  await ensureInsta();
  const rows = (await pool.request().input("id", sql.BigInt, Number(id))
    .query("SELECT " + (first ? "TOP 1 " : "") + "img FROM dbo.insta_manual_photos WHERE listing_id = @id ORDER BY n")).recordset;
  return rows.map((r) => r.img);
}
// Посты, которые ждут ручной публикации (reason = 'manual', статус 'publishing').
async function instaManualPending(acc) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("acc", sql.NVarChar(20), acc).query(
    "SELECT post_id, CAST(listing_id AS NVARCHAR(20)) AS listing_id, created_at FROM dbo.insta_posts WHERE acc = @acc AND reason = 'manual' AND status = 'publishing' AND created_at >= DATEADD(day, -14, SYSUTCDATETIME())")).recordset;
}
async function instaAccounts() {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().query("SELECT acc, ig_user_id, username, token, token_exp, auto, per_day, updated_at FROM dbo.insta_accounts")).recordset;
}
async function instaAccountSet(acc, x) {
  const pool = await getPool();
  await ensureInsta();
  const cols = { ig_user_id: sql.NVarChar(40), username: sql.NVarChar(60), token: sql.NVarChar(800), token_exp: sql.DateTime2(0), auto: sql.Bit, per_day: sql.Int };
  const keys = Object.keys(x).filter((k) => cols[k] && x[k] !== undefined);
  const r = pool.request().input("acc", sql.NVarChar(20), acc);
  keys.forEach((k) => r.input(k, cols[k], x[k]));
  await r.query(`
    IF NOT EXISTS (SELECT 1 FROM dbo.insta_accounts WHERE acc = @acc) INSERT INTO dbo.insta_accounts (acc) VALUES (@acc);
    UPDATE dbo.insta_accounts SET ${keys.map((k) => k + " = @" + k).concat("updated_at = SYSUTCDATETIME()").join(", ")} WHERE acc = @acc;`);
}
async function instaPostAdd(p) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request()
    .input("acc", sql.NVarChar(20), p.acc).input("lid", sql.BigInt, Number(p.listingId))
    .input("status", sql.NVarChar(16), p.status).input("reason", sql.NVarChar(40), p.reason || null)
    .input("mid", sql.NVarChar(40), p.mediaId || null).input("link", sql.NVarChar(300), p.permalink || null)
    .input("cap", sql.NVarChar(2200), p.caption || null).input("err", sql.NVarChar(500), p.error ? String(p.error).slice(0, 500) : null)
    .query(`INSERT INTO dbo.insta_posts (acc, listing_id, status, reason, media_id, permalink, caption, error)
            VALUES (@acc, @lid, @status, @reason, @mid, @link, @cap, @err)`);
}
// Номер поста (post_id) — это и есть его код для комментариев. Поэтому
// строку заводим до публикации: код должен попасть на слайды и в подпись.
async function instaPhotoScoresGet(ids) {
  const list = [...new Set((ids || []).map((x) => Number(x)).filter((x) => Number.isSafeInteger(x) && x > 0))];
  const out = {};
  if (!list.length) return out;
  const pool = await getPool();
  await ensureInsta();
  const rows = (await pool.request().query("SELECT listing_id, overall, reject, reason, best FROM dbo.insta_photo_scores WHERE listing_id IN (" + list.join(",") + ")")).recordset;
  for (const r of rows) {
    let order = [];
    try { order = JSON.parse(r.best || "[]"); } catch { order = []; }
    out[String(r.listing_id)] = { overall: Number(r.overall), reject: !!r.reject, reason: r.reason || "", order: order };
  }
  return out;
}
async function instaPhotoScoreSave(id, s) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("id", sql.BigInt, Number(id)).input("o", sql.Decimal(4, 1), Number(s.overall) || 0).input("rj", sql.Bit, s.reject ? 1 : 0)
    .input("rs", sql.NVarChar(200), String(s.reason || "").slice(0, 200)).input("b", sql.NVarChar(200), JSON.stringify(s.order || []).slice(0, 200))
    .query(`UPDATE dbo.insta_photo_scores SET overall = @o, reject = @rj, reason = @rs, best = @b, at = SYSUTCDATETIME() WHERE listing_id = @id;
            IF @@ROWCOUNT = 0 INSERT INTO dbo.insta_photo_scores (listing_id, overall, reject, reason, best) VALUES (@id, @o, @rj, @rs, @b);`);
}
async function instaPlacesGet(ids) {
  const list = [...new Set((ids || []).map((x) => Number(x)).filter((x) => Number.isSafeInteger(x) && x > 0))];
  const out = {};
  if (!list.length) return out;
  const pool = await getPool();
  await ensureInsta();
  const rows = (await pool.request().query("SELECT listing_id, text, chips FROM dbo.insta_places WHERE listing_id IN (" + list.join(",") + ")")).recordset;
  for (const r of rows) {
    let chips = null;
    try { chips = r.chips ? JSON.parse(r.chips) : null; } catch { /* битая строка — пересчитаем */ }
    out[String(r.listing_id)] = { text: r.text || null, chips: Array.isArray(chips) ? chips : null };
  }
  return out;
}
async function instaPlaceSave(id, p) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("id", sql.BigInt, Number(id)).input("t", sql.NVarChar(120), p && p.text ? String(p.text).slice(0, 120) : null)
    .input("f", sql.NVarChar(200), p && p.facts ? JSON.stringify(p.facts).slice(0, 200) : null)
    .input("c", sql.NVarChar(600), p && p.chips ? chipsJson(p.chips) : null)
    .query(`UPDATE dbo.insta_places SET text = @t, facts = @f, chips = @c, at = SYSUTCDATETIME() WHERE listing_id = @id;
            IF @@ROWCOUNT = 0 INSERT INTO dbo.insta_places (listing_id, text, facts, chips) VALUES (@id, @t, @f, @c);`);
}
// Сколько фактов влезает в колонку целиком — обрезанный JSON не прочитать.
function chipsJson(chips) {
  const a = chips.map(String);
  while (a.length && JSON.stringify(a).length > 600) a.pop();
  return a.length ? JSON.stringify(a) : null;
}
async function instaCardFactsGet(ids) {
  const list = [...new Set((ids || []).map((x) => Number(x)).filter((x) => Number.isSafeInteger(x) && x > 0))];
  const out = {};
  if (!list.length) return out;
  const pool = await getPool();
  await ensureInsta();
  const rows = (await pool.request().query("SELECT listing_id, facts FROM dbo.insta_card_facts WHERE listing_id IN (" + list.join(",") + ")")).recordset;
  for (const r of rows) { try { out[String(r.listing_id)] = JSON.parse(r.facts); } catch { /* битая строка — снимем заново */ } }
  return out;
}
async function instaCardFactsSave(id, f) {
  const pool = await getPool();
  await ensureInsta();
  const j = JSON.stringify({ params: (f.params || []).slice(0, 12), price: f.price || null, desc: (f.desc || []).slice(0, 3), pledged: !!f.pledged,
    verdict: f.verdict ? { mortgage: f.verdict.mortgage || null, why: f.verdict.why ? String(f.verdict.why).slice(0, 80) : null, programs: (f.verdict.programs || []).slice(0, 3), quote: f.verdict.quote ? String(f.verdict.quote).slice(0, 160) : null } : null });
  await pool.request().input("id", sql.BigInt, Number(id)).input("f", sql.NVarChar(2000), j.slice(0, 2000))
    .query(`UPDATE dbo.insta_card_facts SET facts = @f, at = SYSUTCDATETIME() WHERE listing_id = @id;
            IF @@ROWCOUNT = 0 INSERT INTO dbo.insta_card_facts (listing_id, facts) VALUES (@id, @f);`);
}
async function configGet(keys) {
  const pool = await getPool();
  await ensureInsta();
  const r = pool.request();
  const list = (keys || []).map(String);
  list.forEach((k, i) => r.input("k" + i, sql.NVarChar(100), k));
  const rows = list.length ? (await r.query("SELECT k, v FROM dbo.app_config WHERE k IN (" + list.map((_, i) => "@k" + i).join(",") + ")")).recordset : [];
  const out = {};
  rows.forEach((x) => { out[x.k] = x.v; });
  return out;
}
async function configSet(k, v) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("k", sql.NVarChar(100), String(k)).input("v", sql.NVarChar(sql.MAX), v == null ? null : String(v))
    .query(`UPDATE dbo.app_config SET v = @v, updated_at = SYSUTCDATETIME() WHERE k = @k;
            IF @@ROWCOUNT = 0 INSERT INTO dbo.app_config (k, v) VALUES (@k, @v);`);
}
// Какой номер получит следующий пост — для превью.
async function instaNextCode() {
  const pool = await getPool();
  await ensureInsta();
  const r = (await pool.request().query("SELECT CAST(IDENT_CURRENT('dbo.insta_posts') AS INT) + 1 AS n")).recordset[0];
  return r && r.n ? r.n : 1;
}
async function instaPostReserve(acc, listingId, reason) {
  const pool = await getPool();
  await ensureInsta();
  const r = await pool.request().input("acc", sql.NVarChar(20), acc).input("lid", sql.BigInt, Number(listingId)).input("reason", sql.NVarChar(40), reason || null)
    .query("INSERT INTO dbo.insta_posts (acc, listing_id, status, reason) OUTPUT INSERTED.post_id VALUES (@acc, @lid, 'publishing', @reason)");
  return r.recordset[0].post_id;
}
async function instaPostFinish(postId, p) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("id", sql.Int, postId).input("status", sql.NVarChar(16), p.status)
    .input("mid", sql.NVarChar(40), p.mediaId || null).input("link", sql.NVarChar(300), p.permalink || null)
    .input("cap", sql.NVarChar(2200), p.caption || null).input("err", sql.NVarChar(500), p.error ? String(p.error).slice(0, 500) : null)
    .query("UPDATE dbo.insta_posts SET status = @status, media_id = @mid, permalink = @link, caption = @cap, error = @err WHERE post_id = @id");
}
// Пост по коду из комментария: только опубликованный и только этого аккаунта.
async function instaPostByCode(acc, code) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("acc", sql.NVarChar(20), acc).input("id", sql.Int, Number(code) || 0).query(
    "SELECT post_id, CAST(listing_id AS NVARCHAR(20)) AS listing_id, media_id FROM dbo.insta_posts WHERE post_id = @id AND acc = @acc AND status = 'published'")).recordset[0] || null;
}
async function instaPosts(acc, limit) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("acc", sql.NVarChar(20), acc || null).input("n", sql.Int, Math.min(200, Number(limit) || 50)).query(`
    SELECT TOP (@n) p.post_id, p.acc, CAST(p.listing_id AS NVARCHAR(20)) AS listing_id, p.status, p.reason, p.media_id, p.permalink, p.error, p.created_at,
           (SELECT COUNT(*) FROM dbo.insta_dms d WHERE d.media_id = p.media_id AND d.found = 1) AS dms
    FROM dbo.insta_posts p WHERE @acc IS NULL OR p.acc = @acc ORDER BY p.created_at DESC`)).recordset;
}
// Сколько опубликовано аккаунтом с момента since (для дневного лимита).
async function instaPostedSince(acc, since) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("acc", sql.NVarChar(20), acc).input("since", sql.DateTime2(0), since).query(
    "SELECT COUNT(*) AS n, MAX(created_at) AS last_at FROM dbo.insta_posts WHERE acc = @acc AND status = 'published' AND created_at >= @since")).recordset[0];
}
// Событие о комментарии: записать, если такого comment_id ещё не было.
// Возвращает true — новое (можно обрабатывать), false — повтор.
async function instaCommentEventAdd(e) {
  const pool = await getPool();
  await ensureInsta();
  const r = await pool.request().input("cid", sql.NVarChar(40), String(e.commentId)).input("acc", sql.NVarChar(20), e.acc || null)
    .input("mid", sql.NVarChar(40), e.mediaId || null).input("u", sql.NVarChar(60), e.username ? String(e.username).slice(0, 60) : null)
    .input("t", sql.NVarChar(300), e.text ? String(e.text).slice(0, 300) : null).input("st", sql.NVarChar(16), e.status || "seen")
    .query(`IF NOT EXISTS (SELECT 1 FROM dbo.insta_comment_events WHERE comment_id = @cid)
            BEGIN INSERT INTO dbo.insta_comment_events (comment_id, acc, media_id, username, text, status) VALUES (@cid, @acc, @mid, @u, @t, @st); SELECT 1 AS fresh; END
            ELSE SELECT 0 AS fresh;`);
  return !!(r.recordset[0] && r.recordset[0].fresh);
}
// --- Заявки на консультацию -----------------------------------------------
async function consultAdd(l) {
  const pool = await getPool();
  await ensureInsta();
  const r = await pool.request().input("acc", sql.NVarChar(20), l.acc || null).input("igsid", sql.NVarChar(40), l.igsid || null)
    .input("u", sql.NVarChar(60), l.username ? String(l.username).slice(0, 60) : null).input("cid", sql.NVarChar(40), l.commentId || null)
    .input("mid", sql.NVarChar(40), l.mediaId || null).input("t", sql.NVarChar(300), l.text ? String(l.text).slice(0, 300) : null)
    .query("INSERT INTO dbo.insta_consult_leads (acc, igsid, username, comment_id, media_id, text) OUTPUT inserted.id VALUES (@acc, @igsid, @u, @cid, @mid, @t)");
  return r.recordset[0].id;
}
async function consultGet(by, v) {
  const pool = await getPool();
  await ensureInsta();
  const col = by === "comment" ? "comment_id" : by === "id" ? "id" : "igsid";
  return (await pool.request().input("v", by === "id" ? sql.Int : sql.NVarChar(40), by === "id" ? Number(v) : String(v)).query(
    "SELECT TOP 1 * FROM dbo.insta_consult_leads WHERE " + col + " = @v ORDER BY id DESC")).recordset[0] || null;
}
async function consultSet(id, f) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("id", sql.Int, Number(id)).input("st", sql.NVarChar(16), f.status || null)
    .input("ph", sql.NVarChar(40), f.phone || null).input("igsid", sql.NVarChar(40), f.igsid || null)
    .query(`UPDATE dbo.insta_consult_leads SET status = COALESCE(@st, status), igsid = COALESCE(@igsid, igsid),
            phone = COALESCE(@ph, phone), phone_at = CASE WHEN @ph IS NULL THEN phone_at ELSE SYSUTCDATETIME() END WHERE id = @id`);
}
// --- Доступ риэлторов (страница лидов) ------------------------------------
const portalSplit = (v) => String(v || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
function portalShape(u) {
  return u ? Object.assign({}, u, { cities: portalSplit(u.cities), deals: portalSplit(u.deals), props: portalSplit(u.props), districts: portalSplit(u.districts) }) : null;
}
async function portalUserByToken(token) {
  if (!token || String(token).length < 16) return null;
  const pool = await getPool();
  await ensureList(pool);
  return portalShape((await pool.request().input("t", sql.NVarChar(64), String(token)).query(
    "SELECT * FROM dbo.portal_users WHERE token = @t")).recordset[0]);
}
async function portalUsers() {
  const pool = await getPool();
  await ensureList(pool);
  await ensureLeads(pool); // рейтинг читает user_id и fee из krisha_leads
  return (await pool.request().query(`
    SELECT u.*,
      (SELECT COUNT(DISTINCT listing_id) FROM dbo.portal_audit a WHERE a.user_id = u.id AND a.action = 'reveal' AND a.at >= DATEADD(hour, -24, SYSUTCDATETIME())) AS reveals_24h,
      (SELECT COUNT(*) FROM dbo.portal_audit a WHERE a.user_id = u.id AND a.action = 'list' AND a.at >= DATEADD(hour, -24, SYSUTCDATETIME())) AS lists_24h,
      (SELECT COUNT(DISTINCT ip) FROM dbo.portal_audit a WHERE a.user_id = u.id AND a.at >= DATEADD(day, -7, SYSUTCDATETIME())) AS ips_7d,
      -- Рейтинг за 30 дней: открытые номера и до какого этапа дошли лиды риэлтора.
      (SELECT COUNT(DISTINCT listing_id) FROM dbo.portal_audit a WHERE a.user_id = u.id AND a.action = 'reveal' AND a.at >= DATEADD(day, -30, SYSUTCDATETIME())) AS r_reveals,
      rt.r_called, rt.r_meeting, rt.r_contract, rt.r_deposit, rt.r_closed, rt.r_fee
    FROM dbo.portal_users u
    OUTER APPLY (SELECT
        SUM(CASE WHEN s.status IS NOT NULL THEN 1 ELSE 0 END) AS r_called,
        SUM(CASE WHEN s.status IN ('meeting', 'deal', 'deposit', 'closed') THEN 1 ELSE 0 END) AS r_meeting,
        SUM(CASE WHEN s.status IN ('deal', 'deposit', 'closed') THEN 1 ELSE 0 END) AS r_contract,
        SUM(CASE WHEN s.status IN ('deposit', 'closed') THEN 1 ELSE 0 END) AS r_deposit,
        SUM(CASE WHEN s.status = 'closed' THEN 1 ELSE 0 END) AS r_closed,
        SUM(CASE WHEN s.status = 'closed' THEN s.fee ELSE 0 END) AS r_fee
      FROM dbo.krisha_leads s WHERE s.user_id = u.id AND s.updated_at >= DATEADD(day, -30, SYSUTCDATETIME())) rt
    ORDER BY u.id`)).recordset.map(portalShape);
}
async function portalUserSave(u) {
  const pool = await getPool();
  await ensureList(pool);
  const rq = pool.request()
    .input("name", sql.NVarChar(80), String(u.name || "").slice(0, 80))
    .input("cities", sql.NVarChar(200), portalSplit(u.cities).join(","))
    .input("deals", sql.NVarChar(40), portalSplit(u.deals).join(",") || "sale,rent")
    .input("props", sql.NVarChar(80), portalSplit(u.props).join(",") || "flat,house,commercial,land")
    .input("lim", sql.Int, Math.max(1, Math.min(1000, Number(u.phone_limit) || 40)))
    .input("active", sql.Bit, u.active === false || u.active === 0 || u.active === "0" ? 0 : 1)
    // Районы — только в выбранных городах (almaty-… при городе almaty).
    .input("districts", sql.NVarChar(800), portalSplit(u.districts).filter((d) => portalSplit(u.cities).some((c) => d.startsWith(c + "-"))).join(",").slice(0, 800));
  // Доля потока «N:K» (2:0 — первая из двух частей); пусто или 1 — весь поток.
  const pm = /^(\d+):(\d+)$/.exec(String(u.part || "")), pn = pm && Number(pm[1]) >= 2 && Number(pm[1]) <= 10 ? Number(pm[1]) : null;
  rq.input("pn", sql.TinyInt, pn).input("pk", sql.TinyInt, pn ? Number(pm[2]) % pn : null);
  if (u.id) {
    await rq.input("id", sql.Int, Number(u.id)).query(`UPDATE dbo.portal_users SET name = @name, cities = @cities, deals = @deals, props = @props,
      districts = @districts, phone_limit = @lim, active = @active, part_n = @pn, part_k = @pk WHERE id = @id`);
    return Number(u.id);
  }
  const token = require("crypto").randomBytes(18).toString("base64url");
  return (await rq.input("t", sql.NVarChar(64), token).query(`INSERT INTO dbo.portal_users (name, token, cities, deals, props, districts, phone_limit, active, part_n, part_k)
    OUTPUT inserted.id VALUES (@name, @t, @cities, @deals, @props, @districts, @lim, @active, @pn, @pk)`)).recordset[0].id;
}
async function portalNewToken(id) {
  const pool = await getPool();
  await ensureList(pool);
  const token = require("crypto").randomBytes(18).toString("base64url");
  await pool.request().input("id", sql.Int, Number(id)).input("t", sql.NVarChar(64), token).query("UPDATE dbo.portal_users SET token = @t WHERE id = @id");
  return token;
}
// Запись в журнал; возвращает, впервые ли этот IP у пользователя.
async function portalLog(userId, ip, ua, action, listingId, info) {
  const pool = await getPool();
  await ensureList(pool);
  const r = await pool.request().input("u", sql.Int, Number(userId)).input("ip", sql.NVarChar(60), ip ? String(ip).slice(0, 60) : null)
    .input("ua", sql.NVarChar(200), ua ? String(ua).slice(0, 200) : null).input("a", sql.NVarChar(20), action)
    .input("l", sql.BigInt, listingId ? Number(listingId) : null).input("i", sql.NVarChar(400), info ? String(info).slice(0, 400) : null)
    .query(`DECLARE @newip BIT = CASE WHEN @ip IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.portal_audit WHERE user_id = @u AND ip = @ip) THEN 1 ELSE 0 END;
            INSERT INTO dbo.portal_audit (user_id, ip, ua, action, listing_id, info) VALUES (@u, @ip, @ua, @a, @l, @i);
            UPDATE dbo.portal_users SET last_seen = SYSUTCDATETIME(), last_ip = @ip WHERE id = @u;
            SELECT @newip AS newip,
              (SELECT COUNT(DISTINCT ip) FROM dbo.portal_audit WHERE user_id = @u AND at >= DATEADD(hour, -1, SYSUTCDATETIME())) AS ips_1h,
              (SELECT COUNT(*) FROM dbo.portal_audit WHERE user_id = @u AND action = @a AND at >= DATEADD(minute, -10, SYSUTCDATETIME())) AS same_10m`);
  return r.recordset[0];
}
// Какие из этих объявлений риэлтор уже открывал (номер показываем сразу) и
// сколько разных номеров открыл за сутки.
async function portalReveals(userId, ids) {
  const pool = await getPool();
  await ensureList(pool);
  const list = (ids || []).map(Number).filter(Number.isSafeInteger);
  const rq = pool.request().input("u", sql.Int, Number(userId));
  const opened = list.length ? (await rq.query("SELECT DISTINCT listing_id FROM dbo.portal_audit WHERE user_id = @u AND action = 'reveal' AND listing_id IN (" + list.join(",") + ")")).recordset.map((r) => String(r.listing_id)) : [];
  const day = (await pool.request().input("u", sql.Int, Number(userId)).query(
    "SELECT COUNT(DISTINCT listing_id) AS n FROM dbo.portal_audit WHERE user_id = @u AND action = 'reveal' AND at >= DATEADD(hour, -24, SYSUTCDATETIME())")).recordset[0].n;
  return { opened: new Set(opened), day: day };
}
async function portalAudit(userId, limit) {
  const pool = await getPool();
  await ensureList(pool);
  return (await pool.request().input("u", sql.Int, Number(userId) || 0).input("n", sql.Int, Math.max(1, Math.min(2000, Number(limit) || 300))).query(`
    SELECT TOP (@n) a.at, a.user_id, u.name, a.ip, a.ua, a.action, a.listing_id, a.info
    FROM dbo.portal_audit a JOIN dbo.portal_users u ON u.id = a.user_id
    WHERE @u = 0 OR a.user_id = @u ORDER BY a.id DESC`)).recordset;
}
// Этому человеку под этим постом уже писали в директ (по «+» или вопросу).
async function instaCommentAnswered(mediaId, username, exceptCid) {
  if (!mediaId || !username) return false;
  const pool = await getPool();
  await ensureInsta();
  const r = await pool.request().input("mid", sql.NVarChar(40), String(mediaId)).input("u", sql.NVarChar(60), String(username).slice(0, 60))
    .input("cid", sql.NVarChar(40), String(exceptCid || ""))
    .query(`SELECT TOP 1 1 AS x FROM dbo.insta_comment_events
            WHERE media_id = @mid AND username = @u AND comment_id <> @cid AND status IN ('asked', 'replied', 'sent')`);
  return r.recordset.length > 0;
}
// 10.12.2026: @nariman_ovv — человек уже получал гид после проверки подписки (значит, подписан): новый гид даём сразу, без кнопки.
async function instaNarimanSubscriber(acc, username) {
  if (!username) return false;
  const pool = await getPool();
  await ensureInsta();
  const r = await pool.request().input("acc", sql.NVarChar(20), acc).input("u", sql.NVarChar(60), String(username).slice(0, 60))
    .query(`SELECT TOP 1 1 AS x FROM dbo.insta_comment_events
            WHERE acc = @acc AND username = @u AND status = 'sent' AND note NOT LIKE '%подписка не видна%'`);
  return r.recordset.length > 0;
}
async function instaCommentEventSet(commentId, status, note, listingId) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("cid", sql.NVarChar(40), String(commentId)).input("st", sql.NVarChar(16), status)
    .input("n", sql.NVarChar(300), note ? String(note).slice(0, 300) : null).input("lid", sql.BigInt, listingId ? Number(listingId) : null)
    .query("UPDATE dbo.insta_comment_events SET status = @st, note = @n, listing_id = COALESCE(@lid, listing_id) WHERE comment_id = @cid");
}
async function instaHookLogAdd(verified, body) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("s", sql.Bit, verified ? 1 : 0).input("b", sql.NVarChar(4000), String(body || "").slice(0, 4000))
    .query("INSERT INTO dbo.insta_hook_log (sig, body) VALUES (@s, @b); DELETE FROM dbo.insta_hook_log WHERE id <= (SELECT MAX(id) - 200 FROM dbo.insta_hook_log);");
}
async function instaCommentEventGet(commentId) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("cid", sql.NVarChar(40), String(commentId)).query(
    "SELECT comment_id, acc, media_id, username, CAST(listing_id AS NVARCHAR(20)) AS listing_id, status, note, igsid FROM dbo.insta_comment_events WHERE comment_id = @cid")).recordset[0] || null;
}
async function instaCommentEventIgsid(commentId, igsid) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("cid", sql.NVarChar(40), String(commentId)).input("g", sql.NVarChar(40), String(igsid))
    .query("UPDATE dbo.insta_comment_events SET igsid = @g WHERE comment_id = @cid");
}
// Последний комментарий человека, по которому ждём нажатия «Получить номер»
// (если он написал текстом, а не нажал кнопку).
async function instaCommentEventAsked(igsid) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("g", sql.NVarChar(40), String(igsid)).query(
    "SELECT TOP 1 comment_id FROM dbo.insta_comment_events WHERE igsid = @g AND status IN ('asked', 'need_follow') ORDER BY at DESC")).recordset[0] || null;
}
// Нажал кнопку, но не подписан — ждём подписки, через ~20 ч напомним раз.
// Нажатие кнопки под первым сообщением — у всех, подписан человек или нет (для воронки).
// 10.12.2026: @nariman_ovv — последнее предложение гида этому человеку (из базы: память сервера стирается при выкладке).
async function instaNarimanLastOffer(igsid) {
  if (!igsid) return null;
  const pool = await getPool();
  await ensureInsta();
  const r = await pool.request().input("g", sql.NVarChar(40), String(igsid)).query(`
    SELECT TOP 1 comment_id, status, note, tap_at, text FROM dbo.insta_comment_events
    WHERE acc = 'nariman' AND igsid = @g AND status IN ('replied', 'asked') AND at >= DATEADD(day, -7, SYSUTCDATETIME())
    ORDER BY at DESC`);
  return r.recordset[0] || null;
}
// 12.12.2026: предложение, отправленное вручную (досылка пропущенных) без igsid — ищем по имени и привязываем igsid
async function instaNarimanLastOfferByName(username, igsid) {
  if (!username) return null;
  const pool = await getPool();
  await ensureInsta();
  const r = await pool.request().input("u", sql.NVarChar(100), String(username)).query(`
    SELECT TOP 1 comment_id, status, note, tap_at, text FROM dbo.insta_comment_events
    WHERE acc = 'nariman' AND username = @u AND igsid IS NULL AND status IN ('replied', 'asked') AND at >= DATEADD(day, -7, SYSUTCDATETIME())
    ORDER BY at DESC`);
  const ev = r.recordset[0] || null;
  if (ev && igsid) await instaCommentEventIgsid(ev.comment_id, igsid).catch(() => {});
  return ev;
}
async function instaCommentEventTap(commentId) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("cid", sql.NVarChar(40), String(commentId))
    .query("UPDATE dbo.insta_comment_events SET tap_at = COALESCE(tap_at, SYSUTCDATETIME()) WHERE comment_id = @cid");
}
async function instaCommentEventNeedFollow(commentId) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("cid", sql.NVarChar(40), String(commentId))
    .query("UPDATE dbo.insta_comment_events SET status = 'need_follow', tap_at = SYSUTCDATETIME() WHERE comment_id = @cid AND status <> 'replied'");
}
// Кому напомнить: нажали 20–23 ч назад (в пределах суток, пока Instagram
// разрешает писать), так и не подписались, ещё не напоминали.
async function instaCommentEventsToRemind() {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().query(`
    SELECT comment_id, acc, igsid, media_id, CAST(listing_id AS NVARCHAR(20)) AS listing_id FROM dbo.insta_comment_events
    WHERE status = 'need_follow' AND reminded IS NULL AND igsid IS NOT NULL
      AND tap_at BETWEEN DATEADD(hour, -23, SYSUTCDATETIME()) AND DATEADD(hour, -20, SYSUTCDATETIME())`)).recordset;
}
// @nariman_ovv (10.12.2026): нажал кнопку гида, но не подписался — напоминаем через 2–22 ч после нажатия (пока открыто окно 24 ч)
async function instaNarimanToRemind(acc) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("acc", sql.NVarChar(20), acc || "nariman").query(`
    SELECT comment_id, igsid, note FROM dbo.insta_comment_events
    WHERE acc = @acc AND status = 'asked' AND reminded IS NULL AND igsid IS NOT NULL
      AND tap_at BETWEEN DATEADD(hour, -22, SYSUTCDATETIME()) AND DATEADD(hour, -2, SYSUTCDATETIME())`)).recordset;
}
async function instaCommentEventReminded(commentId) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("cid", sql.NVarChar(40), String(commentId)).query("UPDATE dbo.insta_comment_events SET reminded = 1 WHERE comment_id = @cid");
}
// Похожие квартиры рядом из наших опубликованных постов (живые объявления):
// ближе всего и с тем же числом комнат ±1 — первыми.
async function instaSimilarPosts(acc, listingId, n) {
  const pool = await getPool();
  await ensureInsta();
  const base = await instaListing(listingId);
  if (!base || base.lat == null || base.lon == null) return [];
  const rows = (await pool.request().input("acc", sql.NVarChar(20), acc).input("lid", sql.BigInt, Number(listingId))
    .input("lat", sql.Float, base.lat).input("lon", sql.Float, base.lon).input("rooms", sql.Int, base.rooms || null).input("n", sql.Int, Math.min(5, Number(n) || 3)).query(`
    SELECT TOP (@n) p.post_id, p.permalink, c.id, c.rooms, c.area, c.price, c.addr, d.km
    FROM dbo.insta_posts p
    JOIN dbo.krisha_list c ON c.id = p.listing_id
    CROSS APPLY (SELECT SQRT(POWER((c.lat - @lat) * 111.0, 2) + POWER((c.lon - @lon) * 111.0 * COS(RADIANS(@lat)), 2)) AS km) d
    WHERE p.acc = @acc AND p.status = 'published' AND p.permalink IS NOT NULL AND p.listing_id <> @lid
      AND p.created_at >= DATEADD(day, -60, SYSUTCDATETIME()) AND c.storage = 'live' AND c.lat IS NOT NULL
    ORDER BY CASE WHEN @rooms IS NULL OR ABS(ISNULL(c.rooms, 0) - @rooms) <= 1 THEN 0 ELSE 1 END, d.km`)).recordset;
  return rows.map((r) => ({ code: r.post_id, permalink: r.permalink, id: String(r.id), rooms: r.rooms, area: r.area == null ? null : Number(r.area),
    price: Number(r.price), addr: r.addr, km: Number(r.km) }));
}
async function instaCommentEventStats(acc) {
  const pool = await getPool();
  await ensureInsta();
  const r = await pool.request().input("acc", sql.NVarChar(20), acc).query(`
    SELECT COUNT(*) AS day, SUM(CASE WHEN status = 'replied' THEN 1 ELSE 0 END) AS replied, MAX(at) AS last_at
    FROM dbo.insta_comment_events WHERE acc = @acc AND at >= DATEADD(day, -1, SYSUTCDATETIME())`);
  const last = await pool.request().input("acc", sql.NVarChar(20), acc).query(
    "SELECT TOP 5 username, text, status, note, at FROM dbo.insta_comment_events WHERE acc = @acc ORDER BY at DESC");
  // Воронка за 7 и 30 дней: комментарии → сообщение в директ → нажали кнопку → получили номер.
  const fun = await pool.request().input("acc", sql.NVarChar(20), acc).query(`
    SELECT d.days, COUNT(e.comment_id) AS comments,
      SUM(CASE WHEN e.status IN ('asked','need_follow','replied') THEN 1 ELSE 0 END) AS dm,
      SUM(CASE WHEN e.tap_at IS NOT NULL OR e.status = 'replied' THEN 1 ELSE 0 END) AS tapped,
      SUM(CASE WHEN e.status = 'replied' THEN 1 ELSE 0 END) AS phone
    FROM (VALUES (7), (30)) d(days)
    LEFT JOIN dbo.insta_comment_events e ON e.acc = @acc AND e.at >= DATEADD(day, -d.days, SYSUTCDATETIME()) AND e.status <> 'skipped'
    GROUP BY d.days ORDER BY d.days`);
  return Object.assign({}, r.recordset[0], { recent: last.recordset, funnel: fun.recordset });
}
async function instaPostItemsSet(postId, listingIds) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("p", sql.Int, Number(postId)).query("DELETE FROM dbo.insta_post_items WHERE post_id = @p");
  for (let i = 0; i < listingIds.length; i++) {
    await pool.request().input("p", sql.Int, Number(postId)).input("n", sql.Int, i + 1).input("l", sql.BigInt, Number(listingIds[i]))
      .query("INSERT INTO dbo.insta_post_items (post_id, n, listing_id) VALUES (@p, @n, @l)");
  }
}
async function instaPostItems(postId) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("p", sql.Int, Number(postId)).query(
    "SELECT n, CAST(listing_id AS NVARCHAR(20)) AS listing_id FROM dbo.insta_post_items WHERE post_id = @p ORDER BY n")).recordset;
}
async function instaPostByMedia(mediaId) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("mid", sql.NVarChar(40), String(mediaId)).query(
    "SELECT TOP 1 acc, post_id, CAST(listing_id AS NVARCHAR(20)) AS listing_id, media_id FROM dbo.insta_posts WHERE media_id = @mid OR reel_media_id = @mid OR reel_kk_media_id = @mid")).recordset[0] || null;
}
// Пост для ролика вручную: названный или последний вышедший без ролика.
async function instaPostForReel(acc, postId) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("acc", sql.NVarChar(20), acc).input("id", sql.Int, Number(postId) || 0).query(
    `SELECT TOP 1 post_id, CAST(listing_id AS NVARCHAR(20)) AS listing_id, reel_media_id, reel_permalink FROM dbo.insta_posts
     WHERE acc = @acc AND status = 'published' AND media_id IS NOT NULL AND (reason IS NULL OR reason <> 'manual')
       AND (@id = 0 AND reel_media_id IS NULL OR post_id = @id)
     ORDER BY created_at DESC`)).recordset[0] || null;
}
async function instaPostReel(postId, mediaId, permalink) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("id", sql.Int, postId).input("mid", sql.NVarChar(40), mediaId || null).input("link", sql.NVarChar(300), permalink || null)
    .query("UPDATE dbo.insta_posts SET reel_media_id = @mid, reel_permalink = @link WHERE post_id = @id");
}
async function instaPostReelKk(postId, mediaId, permalink) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("id", sql.Int, postId).input("mid", sql.NVarChar(40), mediaId || null).input("link", sql.NVarChar(300), permalink || null)
    .query("UPDATE dbo.insta_posts SET reel_kk_media_id = @mid, reel_kk_permalink = @link WHERE post_id = @id");
}
async function instaRecentMedia(acc, n) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("acc", sql.NVarChar(20), acc).input("n", sql.Int, n || 30).query(
    "SELECT TOP (@n) post_id, media_id, CAST(listing_id AS NVARCHAR(20)) AS listing_id FROM dbo.insta_posts WHERE acc = @acc AND status = 'published' AND media_id IS NOT NULL ORDER BY created_at DESC")).recordset;
}
// Квартиры последних постов аккаунта: ЖК и комнаты — чтобы не повторяться.
async function instaRecentListings(acc, days) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("acc", sql.NVarChar(20), acc).input("d", sql.Int, days || 3).query(`
    SELECT l.complex_id, l.rooms, p.created_at FROM dbo.insta_posts p JOIN dbo.krisha_list l ON l.id = p.listing_id
    WHERE p.acc = @acc AND p.status = 'published' AND p.created_at >= DATEADD(day, -@d, SYSUTCDATETIME())
    ORDER BY p.created_at DESC`)).recordset;
}
async function instaDmAdd(x) {
  const pool = await getPool();
  await ensureInsta();
  await pool.request().input("acc", sql.NVarChar(20), x.acc || null).input("u", sql.NVarChar(60), x.username ? String(x.username).slice(0, 60) : null)
    .input("lid", sql.BigInt, x.listingId ? Number(x.listingId) : null).input("mid", sql.NVarChar(40), x.mediaId || null).input("found", sql.Bit, x.found ? 1 : 0)
    .query("INSERT INTO dbo.insta_dms (acc, username, listing_id, media_id, found) VALUES (@acc, @u, @lid, @mid, @found)");
}
// Какие посты этому человеку уже отдали — чтобы на второй «+» отдать новый.
async function instaDmMedia(username) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("u", sql.NVarChar(60), String(username || "").slice(0, 60)).query(
    "SELECT DISTINCT media_id FROM dbo.insta_dms WHERE username = @u AND found = 1 AND media_id IS NOT NULL")).recordset.map((x) => x.media_id);
}
// Срок хранения записей о запросах — 12 месяцев (так написано в политике
// конфиденциальности /ipoteka1/privacy/). Старше — удаляем.
async function instaDmPrune() {
  const pool = await getPool();
  await ensureInsta();
  const r = await pool.request().query("DELETE FROM dbo.insta_dms WHERE at < DATEADD(month, -12, SYSUTCDATETIME())");
  return r.rowsAffected[0] || 0;
}
async function instaDmStats(days) {
  const pool = await getPool();
  await ensureInsta();
  return (await pool.request().input("d", sql.Int, Math.min(90, Number(days) || 7)).query(`
    SELECT acc, COUNT(*) AS asked, SUM(CASE WHEN found = 1 THEN 1 ELSE 0 END) AS sent, COUNT(DISTINCT username) AS people
    FROM dbo.insta_dms WHERE at >= DATEADD(day, -@d, SYSUTCDATETIME()) GROUP BY acc`)).recordset;
}

async function mortgageLeads(limit) {
  const pool = await getPool();
  await ensureMortgage();
  const r = await pool.request().input("n", sql.Int, Math.min(500, Math.max(1, Number(limit) || 100)))
    .query("SELECT TOP (@n) id, at, name, phone, via, answers, ok, maybe, best, src, campaign, status, note FROM dbo.mortgage_leads ORDER BY at DESC");
  return r.recordset.map((x) => Object.assign({}, x, { answers: (() => { try { return JSON.parse(x.answers || "null"); } catch { return null; } })() }));
}

async function usersCount() {
  const pool = await getPool();
  const r = await pool.request().query("SELECT COUNT(*) AS n FROM dbo.users");
  return r.recordset[0] ? Number(r.recordset[0].n) : 0;
}

// Какие из этих id есть в krisha_list — для сверки по номерам объявлений.
// Самый большой номер объявления в списке — старт обхода по номерам.
async function listMaxId() {
  const pool = await getPool();
  await ensureList(pool);
  const r = await pool.request().query("SELECT MAX(id) AS id FROM dbo.krisha_list");
  return r.recordset[0] && r.recordset[0].id != null ? Number(r.recordset[0].id) : null;
}

// Записанные обходом по номерам без координат (13.11.2026), свежие раньше —
// их дочитывает fresh.
// below — брать номера меньше этого (порциями сверху вниз, без повторов).
async function listWithoutCoords(limit, below) {
  const pool = await getPool();
  await ensureList(pool);
  const r = await pool.request().input("n", sql.Int, Number(limit) || 2000)
    .input("below", sql.BigInt, Number(below) || 9e15).query(`
    SELECT TOP (@n) id, deal, prop, city, price, rooms, area, bumped_on
    FROM dbo.krisha_list
    WHERE id > 1017200000 AND id < @below AND lat IS NULL AND storage = 'live' AND price IS NOT NULL
      AND (user_type = 'owner' OR user_type IS NULL) AND deal = 'sale' AND prop IN ('flat', 'house', 'commercial')
    ORDER BY id DESC`);
  return r.recordset.map((x) => ({ id: Number(x.id), deal: x.deal, prop: x.prop, city: x.city, price: Number(x.price),
    rooms: x.rooms, area: x.area == null ? null : Number(x.area),
    bumpedOn: x.bumped_on ? new Date(x.bumped_on).toISOString().slice(0, 10) : null }));
}

async function knownListIds(ids) {
  const list = (ids || []).map((x) => Number(x)).filter(Boolean);
  if (!list.length) return new Set();
  const pool = await getPool();
  await ensureList(pool);
  const have = new Set();
  for (let i = 0; i < list.length; i += 200) {
    const chunk = list.slice(i, i + 200);
    const req = pool.request();
    const names = chunk.map((id, n) => { req.input("i" + n, sql.BigInt, id); return "@i" + n; });
    const r = await req.query("SELECT id FROM dbo.krisha_list WHERE id IN (" + names.join(",") + ")");
    r.recordset.forEach((x) => have.add(String(x.id)));
  }
  return have;
}

// Дашборд по списку: импорт по дням с разбивкой, поиск и находки, события
// (поднятия, цены, архив), снятые номера. 60 дней, периоды режет клиент.
async function listDashboard(days) {
  const pool = await getPool();
  await ensureList(pool);
  const d = Math.min(120, Math.max(1, Number(days) || 60));
  const q = (sqlText) => pool.request().input("d", sql.Int, d).query(sqlText).then((r) => r.recordset);
  const imports = await q(`
    SELECT CONVERT(char(10), first_seen, 23) AS day, COUNT(*) AS total,
      SUM(CASE WHEN deal='sale' THEN 1 ELSE 0 END) AS sale,
      SUM(CASE WHEN deal='rent' THEN 1 ELSE 0 END) AS rent,
      SUM(CASE WHEN user_type='owner' THEN 1 ELSE 0 END) AS owner,
      SUM(CASE WHEN user_type='specialist' THEN 1 ELSE 0 END) AS specialist,
      SUM(CASE WHEN user_type IN ('company','agent') THEN 1 ELSE 0 END) AS company,
      SUM(CASE WHEN user_type='complex' THEN 1 ELSE 0 END) AS complex
    FROM dbo.krisha_list
    WHERE first_seen >= DATEADD(day, -@d, SYSUTCDATETIME())
    GROUP BY CONVERT(char(10), first_seen, 23) ORDER BY day`);
  const searched = await q(`
    SELECT CONVERT(char(10), searched_at, 23) AS day, COUNT(*) AS searched,
      SUM(CASE WHEN match_count > 0 THEN 1 ELSE 0 END) AS matched
    FROM dbo.krisha_list
    WHERE searched_at IS NOT NULL AND searched_at >= DATEADD(day, -@d, SYSUTCDATETIME())
    GROUP BY CONVERT(char(10), searched_at, 23) ORDER BY day`);
  const photos = await q(`
    SELECT CONVERT(char(10), found_at, 23) AS day,
      COUNT(DISTINCT CASE WHEN photo_match = 1 AND photo_conf >= 0.7 THEN agent_id END) AS photo_ok,
      COUNT(DISTINCT CASE WHEN human_ok = 1 THEN agent_id END) AS human_ok
    FROM dbo.krisha_list_matches
    WHERE found_at >= DATEADD(day, -@d, SYSUTCDATETIME())
    GROUP BY CONVERT(char(10), found_at, 23) ORDER BY day`);
  const events = await q(`
    SELECT CONVERT(char(10), at, 23) AS day,
      SUM(CASE WHEN kind='bump' THEN 1 ELSE 0 END) AS bumps,
      SUM(CASE WHEN kind='price' THEN 1 ELSE 0 END) AS prices,
      SUM(CASE WHEN kind='archived' THEN 1 ELSE 0 END) AS archived,
      SUM(CASE WHEN kind='back' THEN 1 ELSE 0 END) AS back
    FROM dbo.krisha_list_events
    WHERE at >= DATEADD(day, -@d, SYSUTCDATETIME())
    GROUP BY CONVERT(char(10), at, 23) ORDER BY day`);
  const phones = await q(`
    SELECT CONVERT(char(10), phones_at, 23) AS day, COUNT(*) AS phones
    FROM dbo.krisha_list
    WHERE user_type='owner' AND phones_at IS NOT NULL AND phones_at >= DATEADD(day, -@d, SYSUTCDATETIME())
    GROUP BY CONVERT(char(10), phones_at, 23) ORDER BY day`);
  const totals = (await pool.request().query(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN storage='live' THEN 1 ELSE 0 END) AS live,
      SUM(CASE WHEN user_type='owner' THEN 1 ELSE 0 END) AS owner,
      SUM(CASE WHEN user_type='owner' AND phones IS NOT NULL THEN 1 ELSE 0 END) AS owner_phones,
      SUM(CASE WHEN user_type='owner' AND storage='live' AND phones IS NULL THEN 1 ELSE 0 END) AS owner_queue
    FROM dbo.krisha_list`)).recordset[0];
  return { imports, searched, photos, events, phones, totals };
}

// Находки по списку для страницы проверки: агентское, кандидат, что совпало.
async function listMatchReviewRows(limit) {
  const pool = await getPool();
  await ensureList(pool);
  const r = await pool.request().input("n", sql.Int, Number(limit) || 40).query(`
    SELECT TOP (@n) m.id, m.agent_id, m.owner_id, m.param_score, m.photo_match, m.photo_conf,
      m.photo_why, m.human_ok, m.found_at,
      a.title a_title, a.city a_city, a.area a_area, a.rooms a_rooms, a.floor a_floor, a.floors a_floors,
      a.price a_price, a.deal a_deal, a.prop a_prop, a.complex_id a_cx, a.lat a_lat, a.lon a_lon,
      a.addr a_addr, a.storage a_storage, a.bumped_on a_bumped, a.first_seen a_seen, a.photos_c a_pc, a.photos_json a_pj,
      o.title o_title, o.city o_city, o.area o_area, o.rooms o_rooms, o.floor o_floor, o.floors o_floors,
      o.price o_price, o.complex_id o_cx, o.lat o_lat, o.lon o_lon,
      o.addr o_addr, o.storage o_storage, o.bumped_on o_bumped, o.first_seen o_seen, o.phones o_phones, o.photos_c o_pc, o.photos_json o_pj
    FROM dbo.krisha_list_matches m
    JOIN dbo.krisha_list a ON a.id = m.agent_id
    JOIN dbo.krisha_list o ON o.id = m.owner_id
    ORDER BY m.found_at DESC`);
  return r.recordset;
}

async function setListHumanOk(logId, ok) {
  const pool = await getPool();
  await pool.request()
    .input("id", sql.BigInt, Number(logId))
    .input("ok", sql.Bit, ok == null ? null : (ok ? 1 : 0))
    .query("UPDATE dbo.krisha_list_matches SET human_ok = @ok WHERE id = @id");
}

// Последние показания нагрузки базы (Azure SQL обновляет раз в 15 секунд):
// доля процессора, диска и журнала от лимита тарифа. null — не Azure/нет прав.
async function dbLoad() {
  const pool = await getPool();
  try {
    const r = (await pool.request().query(`
      SELECT TOP (1) avg_cpu_percent AS cpu, avg_data_io_percent AS io, avg_log_write_percent AS log_write
      FROM sys.dm_db_resource_stats ORDER BY end_time DESC`)).recordset[0];
    return r ? { cpu: Number(r.cpu), io: Number(r.io), log: Number(r.log_write) } : null;
  } catch { return null; }
}

// Размер базы: лимит и занято, и кто сколько занимает по таблицам и индексам.
// Нужно, когда Azure SQL упирается в квоту и надо решать, что резать.
async function dbSize() {
  const pool = await getPool();
  const head = (await pool.request().query(`
    SELECT DB_NAME() AS db,
      CAST(DATABASEPROPERTYEX(DB_NAME(), 'MaxSizeInBytes') AS BIGINT) / 1048576 AS max_mb,
      (SELECT SUM(CAST(FILEPROPERTY(name, 'SpaceUsed') AS BIGINT)) * 8 / 1024 FROM sys.database_files WHERE type_desc = 'ROWS') AS used_mb,
      (SELECT SUM(CAST(size AS BIGINT)) * 8 / 1024 FROM sys.database_files WHERE type_desc = 'ROWS') AS allocated_mb`)).recordset[0];
  const parts = (await pool.request().query(`
    SELECT t.name AS table_name, ISNULL(i.name, '(heap)') AS index_name, i.type_desc,
      SUM(ps.used_page_count) * 8 / 1024 AS used_mb,
      SUM(CASE WHEN i.index_id IN (0, 1) THEN ps.row_count ELSE 0 END) AS rows_
    FROM sys.dm_db_partition_stats ps
    JOIN sys.indexes i ON i.object_id = ps.object_id AND i.index_id = ps.index_id
    JOIN sys.tables t ON t.object_id = ps.object_id
    GROUP BY t.name, i.name, i.type_desc
    HAVING SUM(ps.used_page_count) * 8 / 1024 >= 1
    ORDER BY used_mb DESC`)).recordset;
  const byTable = {};
  for (const p of parts) { byTable[p.table_name] = (byTable[p.table_name] || 0) + Number(p.used_mb); }
  // Нагрузка за последние минуты (Azure SQL пишет её раз в 15 секунд): если
  // CPU, IO или журнал у 100% — база упёрлась в DTU, а не в место.
  let load = [];
  try {
    load = (await pool.request().query(`
      SELECT TOP (8) CONVERT(varchar(19), end_time, 120) AS at, avg_cpu_percent AS cpu, avg_data_io_percent AS io,
        avg_log_write_percent AS log_write, dtu_limit
      FROM sys.dm_db_resource_stats ORDER BY end_time DESC`)).recordset;
  } catch { /* нет прав или не Azure */ }
  let running = [];
  try {
    running = (await pool.request().query(`
      SELECT TOP (10) r.session_id, r.status, r.wait_type, r.wait_time / 1000 AS wait_s, r.total_elapsed_time / 1000 AS elapsed_s,
        LEFT(t.text, 90) AS sql_text
      FROM sys.dm_exec_requests r CROSS APPLY sys.dm_exec_sql_text(r.sql_handle) t
      WHERE r.session_id <> @@SPID ORDER BY r.total_elapsed_time DESC`)).recordset;
  } catch { /* нет прав */ }
  return { db: head, load: load, running: running,
    tables: Object.entries(byTable).sort((a, b) => b[1] - a[1]).map(([t, mb]) => ({ table: t, used_mb: mb })), parts: parts };
}

// Фото объявления из списка — уменьшенные 560x350, как у objectPhotos.
// Сначала компактная колонка, потом старое JSON-поле (пока не перенесено).
function listPhotoUrls(photosC, photosJson) {
  let arr = [];
  if (photosC) arr = require("./krisha-list.js").unpackPhotos(photosC);
  else if (photosJson) { try { arr = JSON.parse(photosJson); } catch { arr = []; } }
  return (Array.isArray(arr) ? arr : []).map((u) => String(u).replace(/-full\.jpg$/, "-560x350.jpg")).filter(Boolean);
}

// Перенос старых строк: photos_json -> photos_c, старое поле обнуляем, и
// место освобождается по ходу. Пачками, чтобы не держать базу; возвращает
// сколько перенесли и сколько осталось.
// Идём по id (кластерный ключ, дёшево), а не «WHERE photos_json IS NOT NULL»
// — такой поиск по LOB-колонке на 10 DTU не укладывался в таймаут.
async function migrateListPhotos(batch, afterId) {
  const pool = await getPool();
  await ensureList(pool);
  const L = require("./krisha-list.js");
  const n = Math.max(1, Math.min(2000, Number(batch) || 500));
  const rows = (await pool.request().input("n", sql.Int, n).input("after", sql.BigInt, Number(afterId) || 0)
    .query("SELECT TOP (@n) id, photos_json FROM dbo.krisha_list WHERE id > @after ORDER BY id")).recordset;
  let done = 0;
  const todo = rows.filter((r) => r.photos_json);
  for (let i = 0; i < todo.length; i += 5) {
    await Promise.all(todo.slice(i, i + 5).map(async (r) => {
      let urls = [];
      try { urls = JSON.parse(r.photos_json || "[]"); } catch { urls = []; }
      await pool.request()
        .input("id", sql.BigInt, Number(r.id))
        .input("pc", sql.VarChar(2000), L.packPhotos(urls))
        .query("UPDATE dbo.krisha_list SET photos_c = COALESCE(photos_c, @pc), photos_json = NULL WHERE id = @id");
      done++;
    }));
  }
  return { done: done, scanned: rows.length, lastId: rows.length ? Number(rows[rows.length - 1].id) : Number(afterId) || 0,
           finished: rows.length < n };
}

// Страница списка одним запросом: MERGE по VALUES из всех строк и один INSERT
// событий. На 10 DTU двадцать отдельных MERGE на страницу были главным
// потребителем базы; так — один обмен вместо двадцати с лишним.
// Отпечаток объявления со страницы: FNV-1a по всем полям, которые пишет MERGE.
function listSig(fields) {
  const s = JSON.stringify(fields);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h | 0;
}
// Неизменившиеся объявления (отпечаток тот же, что в прошлый раз) — только
// отметка «видели» в узкой krisha_list_seen; MERGE в krisha_list — для новых и
// изменившихся. Обход 440 тыс. живых объявлений иначе каждый круг читал и
// переписывал всю таблицу ради одной отметки (31.10.2026).
// Что импортируем (16.11.2026): только объявления хозяев о продаже квартир,
// домов и коммерции. Агенты, компании, застройщики, аренда, участки — не нужны.
// Неизвестное (пусто) оставляем — уточнится при дочитке. Настройка:
// KRISHA_IMPORT_DEALS (по умолчанию sale), KRISHA_IMPORT_PROPS (flat,house,commercial),
// KRISHA_SAVE_AGENTS=1 — сохранять всё, как раньше. Ответ — по элементу на строку.
const importSet = (env, def) => new Set(String(process.env[env] || def).split(",").map((x) => x.trim()).filter(Boolean));
const listKeepRow = (o) => {
  if (process.env.KRISHA_SAVE_AGENTS === "1") return true;
  if (o.userType && o.userType !== "owner") return false;
  if (o.deal && !importSet("KRISHA_IMPORT_DEALS", "sale").has(o.deal)) return false;
  if (o.prop && !importSet("KRISHA_IMPORT_PROPS", "flat,house,commercial").has(o.prop)) return false;
  return true;
};
async function saveListAdverts(rows, sweepNo) {
  const all = (rows || []).filter((o) => o && o.id);
  const keep = all.filter(listKeepRow);
  if (keep.length === all.length) return saveListAdvertsAll(all, sweepNo);
  const outs = keep.length ? await saveListAdvertsAll(keep, sweepNo) : [];
  let k = 0;
  return all.map((o) => (listKeepRow(o) ? outs[k++] : { id: o.id, added: false, price: false, archived: false, back: false, bump: false, skipped: true }));
}
async function saveListAdvertsAll(rows, sweepNo) {
  const all = (rows || []).filter((o) => o && o.id);
  if (!all.length) return [];
  const uniq = [...new Map(all.map((o) => [String(o.id), o])).values()];
  const pool = await getPool();
  await ensureList(pool);
  const L = require("./krisha-list.js");
  const DIST = require("./districts.js");
  const cut = (v, n) => (v == null || v === "" ? null : String(v).slice(0, n));
  const sweep = sweepNo == null ? null : Number(sweepNo);
  const sigs = new Map();
  for (const o of all) {
    sigs.set(String(o.id), listSig([o.deal, o.prop, o.userType, o.city, o.price, o.rooms, o.area, o.floor, o.floors, o.complexId,
      o.lat, o.lon, cut(o.title, 300), cut(o.addr, 300), cut(o.ownerName, 120), o.photos, cut(o.photo1, 300), o.storage,
      o.bumpedOn || null, L.packPhotos(o.photoUrls), DIST.districtFor(o.city, o.lat, o.lon)]));
  }
  const sr = pool.request().input("sweep", sql.Int, sweep);
  uniq.forEach((o, k) => sr.input("i" + k, sql.BigInt, Number(o.id)).input("g" + k, sql.Int, sigs.get(String(o.id))));
  const same = new Set((await sr.query(`
    DECLARE @t TABLE (id BIGINT PRIMARY KEY, sig INT NOT NULL);
    INSERT INTO @t (id, sig) VALUES ${uniq.map((_, k) => "(@i" + k + ",@g" + k + ")").join(",")};
    UPDATE s SET sweep_no = @sweep, seen_at = SYSUTCDATETIME()
      OUTPUT inserted.id
      FROM dbo.krisha_list_seen s JOIN @t t ON t.id = s.id AND t.sig = s.sig;`)).recordset.map((x) => String(x.id)));
  const list = uniq.filter((o) => !same.has(String(o.id)));
  const quiet = (o) => ({ id: o.id, added: false, price: false, archived: false, back: false, bump: false });
  if (!list.length) return all.map(quiet);
  const req = pool.request().input("sweep", sql.Int, sweep);
  const vals = [];
  list.forEach((o, k) => {
    req.input("g" + k, sql.Int, sigs.get(String(o.id)));
    req.input("id" + k, sql.BigInt, Number(o.id))
      .input("deal" + k, sql.NVarChar(10), cut(o.deal, 10))
      .input("prop" + k, sql.NVarChar(20), cut(o.prop, 20))
      .input("ut" + k, sql.NVarChar(20), cut(o.userType, 20))
      .input("city" + k, sql.NVarChar(40), cut(o.city, 40))
      .input("price" + k, sql.BigInt, o.price == null ? null : Number(o.price))
      .input("rooms" + k, sql.Int, o.rooms == null ? null : Number(o.rooms))
      .input("area" + k, sql.Decimal(9, 2), o.area == null ? null : Number(o.area))
      .input("floor" + k, sql.Int, o.floor == null ? null : Number(o.floor))
      .input("floors" + k, sql.Int, o.floors == null ? null : Number(o.floors))
      .input("cxid" + k, sql.BigInt, o.complexId == null ? null : Number(o.complexId))
      .input("lat" + k, sql.Decimal(11, 7), o.lat == null ? null : Number(o.lat))
      .input("lon" + k, sql.Decimal(11, 7), o.lon == null ? null : Number(o.lon))
      .input("title" + k, sql.NVarChar(300), cut(o.title, 300))
      .input("addr" + k, sql.NVarChar(300), cut(o.addr, 300))
      .input("owner" + k, sql.NVarChar(120), cut(o.ownerName, 120))
      .input("photos" + k, sql.Int, o.photos == null ? null : Number(o.photos))
      .input("photo1" + k, sql.NVarChar(300), cut(o.photo1, 300))
      .input("storage" + k, sql.NVarChar(20), cut(o.storage, 20))
      .input("bumped" + k, sql.Date, o.bumpedOn || null)
      .input("pc" + k, sql.VarChar(2000), L.packPhotos(o.photoUrls))
      .input("dist" + k, sql.NVarChar(40), DIST.districtFor(o.city, o.lat, o.lon));
    vals.push("(@id" + k + ",@deal" + k + ",@prop" + k + ",@ut" + k + ",@city" + k + ",@price" + k + ",@rooms" + k +
      ",@area" + k + ",@floor" + k + ",@floors" + k + ",@cxid" + k + ",@lat" + k + ",@lon" + k + ",@title" + k +
      ",@addr" + k + ",@owner" + k + ",@photos" + k + ",@photo1" + k + ",@storage" + k + ",@bumped" + k + ",@pc" + k + ",@dist" + k + ")");
  });
  const r = await req.query(`
    MERGE dbo.krisha_list AS t
    USING (VALUES ${vals.join(",")}) AS s
      (id, deal, prop, user_type, city, price, rooms, area, floor, floors, complex_id, lat, lon,
       title, addr, owner_name, photos, photo1, storage, bumped_on, photos_c, district)
    ON t.id = s.id
    WHEN MATCHED THEN UPDATE SET
      deal = s.deal, prop = s.prop, user_type = s.user_type, city = COALESCE(s.city, t.city),
      price = s.price, rooms = s.rooms, area = s.area, floor = s.floor, floors = s.floors,
      complex_id = s.complex_id, lat = s.lat, lon = s.lon, district = COALESCE(s.district, t.district), title = s.title, addr = s.addr,
      owner_name = s.owner_name, photos = s.photos, photo1 = s.photo1, storage = s.storage,
      bumped_on = COALESCE(s.bumped_on, t.bumped_on), photos_c = COALESCE(s.photos_c, t.photos_c), photos_json = NULL,
      last_seen = SYSUTCDATETIME(), seen_count = t.seen_count + 1, sweep_no = @sweep
    WHEN NOT MATCHED THEN INSERT
      (id, deal, prop, user_type, city, price, rooms, area, floor, floors, complex_id, lat, lon, district,
       title, addr, owner_name, photos, photo1, storage, bumped_on, photos_c, sweep_no)
      VALUES (s.id, s.deal, s.prop, s.user_type, s.city, s.price, s.rooms, s.area, s.floor, s.floors, s.complex_id, s.lat, s.lon, s.district,
       s.title, s.addr, s.owner_name, s.photos, s.photo1, s.storage, s.bumped_on, s.photos_c, @sweep)
    OUTPUT $action AS act, inserted.id AS id, deleted.price AS old_price, deleted.storage AS old_storage,
           deleted.bumped_on AS old_bumped;
    MERGE dbo.krisha_list_seen AS t
    USING (VALUES ${list.map((_, k) => "(@id" + k + ",@g" + k + ")").join(",")}) AS s (id, sig) ON t.id = s.id
    WHEN MATCHED THEN UPDATE SET sig = s.sig, sweep_no = @sweep, seen_at = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN INSERT (id, sig, sweep_no) VALUES (s.id, s.sig, @sweep);`);
  const byId = {};
  for (const row of r.recordset) byId[String(row.id)] = row;
  const out = [];
  const events = [];
  for (const o of all) {
    if (same.has(String(o.id))) { out.push(quiet(o)); continue; }
    const row = byId[String(o.id)] || {};
    const res = { id: o.id, added: row.act === "INSERT", price: false, archived: false, back: false, bump: false };
    if (res.added) events.push([o.id, "new", null, o.price]);
    else if (row.act === "UPDATE") {
      const oldP = row.old_price == null ? null : Number(row.old_price);
      if (oldP != null && o.price != null && oldP !== Number(o.price)) { res.price = true; res.oldPrice = oldP; events.push([o.id, "price", oldP, o.price]); }
      const was = row.old_storage || null, now = o.storage || null;
      if (was !== now && (was === "live" || now === "live")) {
        if (now === "live") { res.back = true; events.push([o.id, "back", null, null]); }
        else { res.archived = true; events.push([o.id, "archived", null, null]); }
      }
      const oldB = row.old_bumped ? new Date(row.old_bumped).toISOString().slice(0, 10) : null;
      if (oldB && o.bumpedOn && o.bumpedOn > oldB) { res.bump = true; events.push([o.id, "bump", null, null]); }
    }
    out.push(res);
  }
  if (events.length) {
    const er = pool.request().input("sweep", sql.Int, sweepNo == null ? null : Number(sweepNo));
    const ev = events.map(([id, kind, op, np], k) => {
      er.input("eid" + k, sql.BigInt, Number(id)).input("ek" + k, sql.NVarChar(16), kind)
        .input("eo" + k, sql.BigInt, op == null ? null : Number(op)).input("en" + k, sql.BigInt, np == null ? null : Number(np));
      return "(@eid" + k + ",@ek" + k + ",@eo" + k + ",@en" + k + ",@sweep)";
    });
    await er.query("INSERT INTO dbo.krisha_list_events (id, kind, old_price, new_price, sweep_no) VALUES " + ev.join(","));
  }
  return out;
}

async function listStats() {
  const pool = await getPool();
  await ensureList(pool);
  const tot = (await pool.request().query(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN storage = 'live' THEN 1 ELSE 0 END) AS live,
      SUM(CASE WHEN user_type = 'owner' THEN 1 ELSE 0 END) AS owner,
      SUM(CASE WHEN city IS NULL THEN 1 ELSE 0 END) AS city_null,
      SUM(CASE WHEN lat IS NOT NULL THEN 1 ELSE 0 END) AS with_geo,
      SUM(CASE WHEN complex_id IS NOT NULL THEN 1 ELSE 0 END) AS with_complex,
      MIN(first_seen) AS since
    FROM dbo.krisha_list`)).recordset[0];
  const ev = (await pool.request().query(`
    SELECT kind, COUNT(*) AS n FROM dbo.krisha_list_events
    WHERE at >= DATEADD(hour, -24, SYSUTCDATETIME()) GROUP BY kind`)).recordset;
  const bumps = (await pool.request().query(`
    SELECT bumped_on, COUNT(*) AS n FROM dbo.krisha_list
    WHERE bumped_on >= DATEADD(day, -7, CAST(SYSUTCDATETIME() AS DATE))
    GROUP BY bumped_on ORDER BY bumped_on DESC`)).recordset;
  const byDeal = (await pool.request().query(`
    SELECT deal, prop, COUNT(*) AS n FROM dbo.krisha_list GROUP BY deal, prop`)).recordset;
  // Телефоны хозяев: сколько уже с номером, сколько живых ещё без него.
  const ph=(await pool.request().query(`
    SELECT
      (SELECT COUNT(*) FROM dbo.krisha_list WHERE user_type = 'owner' AND phones IS NOT NULL) AS owners_with_phone,
      (SELECT COUNT(*) FROM dbo.krisha_list WHERE user_type = 'owner' AND storage = 'live' AND phones IS NULL) AS owners_live_no_phone`)).recordset[0];
  return { total: tot, events24h: ev, byDealProp: byDeal, bumpedByDay: bumps, phones: ph };
}

// Сколько объявлений в krisha_list уже с номером: всего, хозяев, живых,
// по типу сделки, снято сегодня и за неделю; отдельно — промахи по причинам.
// Считается на каждый запрос: строк с номером мало, индексы фильтрованные.
async function listPhoneCounts() {
  const pool = await getPool();
  await ensureList(pool);
  const w = (await pool.request().query(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN user_type = 'owner' THEN 1 ELSE 0 END) AS owners,
      SUM(CASE WHEN user_type <> 'owner' OR user_type IS NULL THEN 1 ELSE 0 END) AS agents,
      SUM(CASE WHEN storage = 'live' THEN 1 ELSE 0 END) AS live,
      SUM(CASE WHEN storage <> 'live' THEN 1 ELSE 0 END) AS archived,
      SUM(CASE WHEN deal = 'sale' THEN 1 ELSE 0 END) AS sale,
      SUM(CASE WHEN deal = 'rent' THEN 1 ELSE 0 END) AS rent,
      SUM(CASE WHEN phones_at >= CAST(SYSUTCDATETIME() AS DATE) THEN 1 ELSE 0 END) AS today,
      SUM(CASE WHEN phones_at >= DATEADD(day, -7, SYSUTCDATETIME()) THEN 1 ELSE 0 END) AS last7d,
      MAX(phones_at) AS last_at
    FROM dbo.krisha_list WHERE phones IS NOT NULL`)).recordset[0];
  const miss = (await pool.request().query(`
    SELECT phone_state, COUNT(*) AS n FROM dbo.krisha_list
    WHERE phones IS NULL AND phone_state IS NOT NULL GROUP BY phone_state`)).recordset;
  const misses = {};
  for (const m of miss) misses[m.phone_state] = m.n;
  return { withPhones: w, misses: misses };
}

// Для сторожа номеров: когда пришёл последний номер, сколько за последние
// minutes минут и сколько объявлений сейчас «в работе» у вкладок плагина.
// Оба запроса идут по фильтрованным индексам (IX_klist_withphone, IX_klist_lease).
// Когда в список попало последнее новое объявление — сторож обхода после перезапуска сервера.
async function listLastNew() {
  const pool = await getPool();
  await ensureList(pool);
  return (await pool.request().query("SELECT MAX(first_seen) AS t FROM dbo.krisha_list")).recordset[0].t;
}
async function listPhoneFlow(minutes) {
  const pool = await getPool();
  await ensureList(pool);
  return (await pool.request().input("m", sql.Int, Number(minutes) || 10).query(`
    SELECT (SELECT MAX(phones_at) FROM dbo.krisha_list WHERE phones IS NOT NULL) AS last_at,
           (SELECT COUNT(*) FROM dbo.krisha_list WHERE phones IS NOT NULL AND phones_at >= DATEADD(minute, -@m, SYSUTCDATETIME())) AS recent,
           (SELECT COUNT(*) FROM dbo.krisha_list WHERE phone_lease_until > SYSUTCDATETIME()) AS leased`)).recordset[0];
}

// Размер очереди — живые хозяева без номера. Это сотни тысяч строк, поэтому
// считается отдельно и кэшируется на стороне сервера.
async function listPhoneQueueSize() {
  const pool = await getPool();
  await ensureList(pool);
  const q = (await pool.request().query(`
    SELECT COUNT(*) AS n FROM dbo.krisha_list
    WHERE user_type = 'owner' AND storage = 'live' AND phones IS NULL`)).recordset[0];
  return q.n;
}

// Кто быстрее и полнее: список карты или обход по id. Считаем по общему
// окну — с момента, когда список начал писать.
async function listCompare() {
  const pool = await getPool();
  await ensureList(pool);
  await ensureObjects(pool);
  const r = (await pool.request().query(`
    DECLARE @since DATETIME2(0) = (SELECT MIN(first_seen) FROM dbo.krisha_list);
    SELECT
      @since AS since,
      (SELECT COUNT(*) FROM dbo.krisha_list) AS list_total,
      (SELECT COUNT(*) FROM dbo.krisha_objects) AS obj_total,
      (SELECT COUNT(*) FROM dbo.krisha_list l WHERE NOT EXISTS (SELECT 1 FROM dbo.krisha_objects o WHERE o.id = l.id)) AS list_only,
      (SELECT COUNT(*) FROM dbo.krisha_list l WHERE l.storage = 'live' AND l.id >= (SELECT MIN(id) FROM dbo.krisha_objects)
         AND NOT EXISTS (SELECT 1 FROM dbo.krisha_objects o WHERE o.id = l.id)) AS list_only_in_scan_range,
      (SELECT COUNT(*) FROM dbo.krisha_objects o WHERE o.first_seen >= @since
         AND NOT EXISTS (SELECT 1 FROM dbo.krisha_list l WHERE l.id = o.id)) AS obj_only_since,
      (SELECT COUNT(*) FROM dbo.krisha_list l JOIN dbo.krisha_objects o ON o.id = l.id
         WHERE o.first_seen >= @since AND l.first_seen < o.first_seen) AS list_first,
      (SELECT COUNT(*) FROM dbo.krisha_list l JOIN dbo.krisha_objects o ON o.id = l.id
         WHERE o.first_seen >= @since AND l.first_seen > o.first_seen) AS scan_first,
      (SELECT AVG(CAST(DATEDIFF(minute, o.first_seen, l.first_seen) AS FLOAT)) FROM dbo.krisha_list l JOIN dbo.krisha_objects o ON o.id = l.id
         WHERE o.first_seen >= @since AND l.first_seen >= @since) AS avg_list_minus_scan_min`)).recordset[0];
  return r;
}

// Какие из этих id уже есть в krisha_objects. Скан спрашивает это перед
// чтением окна и не тратит прокси на то, что уже лежит в базе (например,
// пришло минутой раньше через выдачу).
async function knownObjectIds(ids) {
  const list = (ids || []).map((x) => Number(x)).filter(Boolean);
  if (!list.length) return new Set();
  const pool = await getPool();
  await ensureObjects(pool);
  const have = new Set();
  for (let i = 0; i < list.length; i += 200) {
    const chunk = list.slice(i, i + 200);
    const req = pool.request();
    const names = chunk.map((id, n) => { req.input("i" + n, sql.BigInt, id); return "@i" + n; });
    const r = await req.query("SELECT id FROM dbo.krisha_objects WHERE id IN (" + names.join(",") + ")");
    r.recordset.forEach((x) => have.add(String(x.id)));
  }
  return have;
}

// Дата поднятия для строки, сохранённой до появления колонки added_on: берём
// из сохранённого window.data и дописываем в колонку, чтобы второй раз не
// распаковывать. Возвращает строку YYYY-MM-DD или null.
async function fillAddedOn(id) {
  const pool = await getPool();
  const r = await pool.request().input("id", sql.BigInt, Number(id))
    .query("SELECT added_on, data_gz FROM dbo.krisha_objects WHERE id = @id");
  if (!r.recordset.length) return null;
  const row = r.recordset[0];
  if (row.added_on) return row.added_on;
  if (!row.data_gz) return null;
  let added = null;
  try {
    const j = JSON.parse(require("zlib").gunzipSync(row.data_gz).toString("utf8"));
    const c = (j.adverts && j.adverts[0]) || {};
    added = c.addedAt || null;
  } catch { return null; }
  if (!added) return null;
  await pool.request().input("id", sql.BigInt, Number(id)).input("d", sql.Date, added)
    .query("UPDATE dbo.krisha_objects SET added_on = @d WHERE id = @id AND added_on IS NULL").catch(() => {});
  return added;
}

// Записать кандидата в журнал находок (для ручной проверки и статистики).
async function logMatchCandidate(m) {
  const pool = await getPool();
  await ensureObjects(pool);
  await pool.request()
    .input("agent", sql.BigInt, Number(m.agentId))
    .input("owner", sql.BigInt, Number(m.ownerId))
    .input("deal", sql.NVarChar(10), m.deal || null)
    .input("prop", sql.NVarChar(20), m.prop || null)
    .input("city", sql.NVarChar(40), m.city || null)
    .input("score", sql.Int, m.paramScore == null ? null : Number(m.paramScore))
    .input("pm", sql.Bit, m.photoMatch == null ? null : (m.photoMatch ? 1 : 0))
    .input("pc", sql.Float, m.photoConf == null ? null : Number(m.photoConf))
    .input("pw", sql.NVarChar(400), m.photoWhy ? String(m.photoWhy).slice(0, 400) : null)
    .query(`INSERT INTO dbo.krisha_match_log
      (agent_id, owner_id, deal, prop, city, param_score, photo_match, photo_conf, photo_why)
      VALUES (@agent, @owner, @deal, @prop, @city, @score, @pm, @pc, @pw)`);
}

// Самый большой известный id — стартовая точка курсора сканера: дальше него
// объявлений ещё нет, оттуда и идём вперёд. Берём максимум из обеих таблиц.
async function maxKnownId() {
  const pool = await getPool();
  await ensureObjects(pool);
  const r = await pool.request().query(
    "SELECT MAX(m) AS mx FROM (SELECT MAX(id) AS m FROM dbo.krisha_flats " +
    "UNION ALL SELECT MAX(id) AS m FROM dbo.krisha_objects) x");
  // mssql отдаёт BIGINT строкой — вернём число, иначе cursor + k склеит строки.
  return r.recordset[0].mx == null ? null : Number(r.recordset[0].mx);
}

// Одно объявление из потока: разобранные поля + сам window.data (gzip).
async function saveObject(o) {
  const pool = await getPool();
  await ensureObjects(pool);
  await pool.request()
    .input("id", sql.BigInt, Number(o.id))
    .input("deal", sql.NVarChar(10), o.deal || null)
    .input("prop", sql.NVarChar(20), o.prop || null)
    .input("ut", sql.NVarChar(20), o.userType || null)
    .input("city", sql.NVarChar(40), o.city || null)
    .input("created", sql.Date, o.createdOn || null)
    .input("added", sql.Date, o.addedOn || null)
    .input("price", sql.BigInt, o.price == null ? null : Number(o.price))
    .input("rooms", sql.Int, o.rooms == null ? null : Number(o.rooms))
    .input("area", sql.Decimal(9, 2), o.area == null ? null : Number(o.area))
    .input("lat", sql.Decimal(11, 7), o.lat == null ? null : Number(o.lat))
    .input("lon", sql.Decimal(11, 7), o.lon == null ? null : Number(o.lon))
    .input("title", sql.NVarChar(300), o.title || null)
    .input("floor", sql.Int, o.floor == null ? null : Number(o.floor))
    .input("floors", sql.Int, o.floors == null ? null : Number(o.floors))
    .input("cxid", sql.BigInt, o.complexId == null ? null : Number(o.complexId))
    .input("district", sql.NVarChar(120), o.district || null)
    .input("mkr", sql.NVarChar(120), o.mkr || null)
    .input("sslug", sql.NVarChar(160), o.streetSlug || null)
    .input("hnum", sql.NVarChar(40), o.houseNum || null)
    .input("byear", sql.Int, o.buildYear == null ? null : Number(o.buildYear))
    .input("house", sql.NVarChar(60), o.house || null)
    .input("toilet", sql.NVarChar(40), o.toilet || null)
    .input("gz", sql.VarBinary(sql.MAX), o.dataGz || null)
    .query(`
      MERGE dbo.krisha_objects AS t
      USING (SELECT @id AS id) AS s ON t.id = s.id
      WHEN MATCHED THEN UPDATE SET
        deal = @deal, prop = @prop, user_type = @ut, city = @city,
        created_on = COALESCE(@created, t.created_on), added_on = COALESCE(@added, t.added_on),
        price = @price, rooms = @rooms,
        area = @area, lat = @lat, lon = @lon, title = @title,
        floor = @floor, floors = @floors, complex_id = @cxid, district = @district,
        mkr = @mkr, street_slug = @sslug, house_num = @hnum,
        build_year = COALESCE(@byear, t.build_year), house = COALESCE(@house, t.house),
        toilet = COALESCE(@toilet, t.toilet),
        data_gz = COALESCE(@gz, t.data_gz), last_seen = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN INSERT
        (id, deal, prop, user_type, city, created_on, added_on, price, rooms, area, lat, lon, title,
         floor, floors, complex_id, district, mkr, street_slug, house_num, build_year, house, toilet, data_gz)
        VALUES (@id, @deal, @prop, @ut, @city, @created, @added, @price, @rooms, @area, @lat, @lon, @title,
         @floor, @floors, @cxid, @district, @mkr, @sslug, @hnum, @byear, @house, @toilet, @gz);`);
}

// Узнать ту же самую недвижимость в объявлении агента — но по полному потоку
// (krisha_objects), не только по квартирам-на-продажу. Возвращаем объявления
// ХОЗЯЕВ той же сделки и типа (аренда против аренды, дом против дома). Логика
// та же, что в findFlats: дом опознаём по ЖК или координатам (любой из двух),
// дальше площадь/комнаты/этаж; поле неизвестно с одной стороны — не исключаем.
async function findObjects(q, limit) {
  const pool = await getPool();
  await ensureObjects(pool);
  const area = Number(q.area);
  if (!area) return [];
  const tol = 5; // площадь иногда указывают неверно — тот же допуск, что в findFlats
  const r = await pool.request()
    .input("deal", sql.NVarChar(10), q.deal || null)
    .input("prop", sql.NVarChar(20), q.prop || null)
    .input("lo", sql.Decimal(9, 2), area - tol)
    .input("hi", sql.Decimal(9, 2), area + tol)
    .input("city", sql.NVarChar(40), q.city || null)
    .input("rooms", sql.Int, q.rooms ? Number(q.rooms) : null)
    .input("floor", sql.Int, q.floor ? Number(q.floor) : null)
    .input("floors", sql.Int, q.floors ? Number(q.floors) : null)
    .input("cxid", sql.BigInt, q.complexId ? Number(q.complexId) : null)
    .input("district", sql.NVarChar(120), q.district || null)
    .input("sslug", sql.NVarChar(160), q.streetSlug || null)
    .input("hnum", sql.NVarChar(40), q.houseNum || null)
    .input("lat", sql.Decimal(11, 7), q.lat == null ? null : Number(q.lat))
    .input("lon", sql.Decimal(11, 7), q.lon == null ? null : Number(q.lon))
    .input("year", sql.Int, q.buildYear ? Number(q.buildYear) : null)
    .input("house", sql.NVarChar(60), q.house || null)
    .input("toilet", sql.NVarChar(40), q.toilet || null)
    .input("exid", sql.BigInt, q.id ? Number(q.id) : null)
    .input("n", sql.Int, Number(limit) || 12)
    .query(`
      SELECT TOP (@n) f.id, f.deal, f.prop, f.user_type, f.city, f.area, f.rooms, f.floor, f.floors,
        f.complex_id, f.district, f.street_slug, f.house_num, f.lat, f.lon, f.price, f.title, f.created_on,
        f.added_on, f.first_seen, f.build_year, f.house, f.toilet,
        IIF(@rooms IS NOT NULL AND f.rooms = @rooms, 2, 0)
          + IIF(@cxid IS NOT NULL AND f.complex_id = @cxid, 4, 0)
          + IIF(@lat IS NOT NULL AND f.lat IS NOT NULL
                AND ABS(f.lat - @lat) < 0.0006 AND ABS(f.lon - @lon) < 0.0008, 6, 0)
          + IIF(@sslug IS NOT NULL AND f.street_slug = @sslug, 3, 0)
          + IIF(@hnum IS NOT NULL AND @sslug IS NOT NULL
                AND f.house_num = @hnum AND f.street_slug = @sslug, 4, 0)
          + IIF(@floor IS NOT NULL AND f.floor = @floor, 2, 0)
          + IIF(@floors IS NOT NULL AND f.floors = @floors, 1, 0)
          + IIF(@district IS NOT NULL AND f.district = @district, 1, 0)
          + IIF(@year IS NOT NULL AND f.build_year = @year, 1, 0)
          + IIF(@house IS NOT NULL AND f.house = @house, 1, 0)
          + IIF(@toilet IS NOT NULL AND f.toilet = @toilet, 1, 0) AS score
      FROM dbo.krisha_objects f
      WHERE f.user_type = 'owner'
        AND (@deal IS NULL OR f.deal = @deal)
        AND (@prop IS NULL OR f.prop = @prop)
        AND (@exid IS NULL OR f.id <> @exid)
        AND f.area BETWEEN @lo AND @hi
        AND (@city IS NULL OR f.city = @city)
        AND (@rooms IS NULL OR f.rooms IS NULL OR f.rooms = @rooms)
        AND (@floor IS NULL OR f.floor IS NULL OR f.floor = @floor)
        AND (@floors IS NULL OR f.floors IS NULL OR f.floors = @floors)
        AND (@hnum IS NULL OR f.house_num IS NULL OR @sslug IS NULL OR f.street_slug IS NULL
             OR f.street_slug <> @sslug OR f.house_num = @hnum)
        AND (@lat IS NULL OR f.lat IS NULL
             OR (ABS(f.lat - @lat) < 0.0006 AND ABS(f.lon - @lon) < 0.0008))
        -- Год постройки/тип дома/санузел — null-tolerant: исключаем, только
        -- если поле известно с обеих сторон и не совпало (год ±1 на разнобой).
        AND (@year IS NULL OR f.build_year IS NULL OR ABS(f.build_year - @year) <= 1)
        AND (@house IS NULL OR f.house IS NULL OR f.house = @house)
        AND (@toilet IS NULL OR f.toilet IS NULL OR f.toilet = @toilet)
        -- Опознание дома обязательно: ЖК или координаты, любой из двух.
        AND (
          (@cxid IS NOT NULL AND f.complex_id = @cxid)
          OR (@lat IS NOT NULL AND f.lat IS NOT NULL
              AND ABS(f.lat - @lat) < 0.0006 AND ABS(f.lon - @lon) < 0.0008)
        )
      ORDER BY score DESC, f.id DESC`);
  return r.recordset;
}

// Свежие агентские объявления, для которых ещё не искали оригинал хозяина.
// Только те, у кого есть по чему опознать дом (ЖК или координаты) и площадь —
// иначе искать нечем. Застройщиков (complex) не берём: у них нет «хозяина».
async function agentsToMatch(limit) {
  const pool = await getPool();
  await ensureObjects(pool);
  const r = await pool.request().input("n", sql.Int, Number(limit) || 100).query(`
    SELECT TOP (@n) id, deal, prop, city, area, rooms, floor, floors,
      complex_id, district, street_slug, house_num, lat, lon, build_year, house, toilet, title, user_type,
      created_on, added_on, first_seen
    FROM dbo.krisha_objects
    WHERE searched_at IS NULL
      AND user_type IN ('specialist', 'company', 'agent')
      AND area IS NOT NULL
      AND (complex_id IS NOT NULL OR lat IS NOT NULL)
    ORDER BY id DESC`);
  return r.recordset;
}

// Отметить, что по агентскому объявлению искали, и записать исход.
async function recordSearched(id, count, topId) {
  const pool = await getPool();
  await pool.request()
    .input("id", sql.BigInt, Number(id))
    .input("cnt", sql.Int, Number(count) || 0)
    .input("top", sql.BigInt, topId ? Number(topId) : null)
    .query(`UPDATE dbo.krisha_objects
            SET searched_at = SYSUTCDATETIME(), match_count = @cnt, match_top = @top
            WHERE id = @id`);
}

// Эффективность инструмента: сколько агентских проверили и у скольких нашёлся
// хозяин — всего и по дням. По этому видно рост со временем.
async function matchStats() {
  const pool = await getPool();
  await ensureObjects(pool);
  const tot = (await pool.request().query(`
    SELECT
      COUNT(*) AS searched,
      SUM(CASE WHEN match_count > 0 THEN 1 ELSE 0 END) AS matched
    FROM dbo.krisha_objects WHERE searched_at IS NOT NULL`)).recordset[0];
  const byDay = (await pool.request().query(`
    SELECT CAST(searched_at AS DATE) AS day,
      COUNT(*) AS searched,
      SUM(CASE WHEN match_count > 0 THEN 1 ELSE 0 END) AS matched
    FROM dbo.krisha_objects WHERE searched_at IS NOT NULL
    GROUP BY CAST(searched_at AS DATE) ORDER BY day DESC`)).recordset;
  return { total: tot, byDay: byDay };
}

// Находки для дашборда-ревью: последние строки журнала с деталями искомого
// (агентского) и кандидата (хозяина) рядом — для ручной проверки по фото.
async function matchReviewRows(limit) {
  const pool = await getPool();
  await ensureObjects(pool);
  const r = await pool.request().input("n", sql.Int, Number(limit) || 40).query(`
    SELECT TOP (@n) m.id, m.agent_id, m.owner_id, m.param_score, m.photo_match, m.photo_conf,
      m.photo_why, m.human_ok, m.found_at,
      a.title a_title, a.city a_city, a.area a_area, a.rooms a_rooms, a.floor a_floor,
      a.floors a_floors, a.price a_price, a.deal a_deal, a.prop a_prop,
      a.build_year a_year, a.house a_house, a.toilet a_toilet,
      a.complex_id a_cx, a.lat a_lat, a.lon a_lon, a.district a_district,
      a.street_slug a_sslug, a.house_num a_hnum,
      a.created_on a_created, a.added_on a_added, a.first_seen a_seen,
      o.created_on o_created, o.added_on o_added, o.first_seen o_seen,
      o.title o_title, o.area o_area, o.rooms o_rooms, o.floor o_floor, o.floors o_floors,
      o.price o_price, o.build_year o_year, o.house o_house, o.toilet o_toilet,
      o.complex_id o_cx, o.lat o_lat, o.lon o_lon, o.district o_district,
      o.street_slug o_sslug, o.house_num o_hnum
    FROM dbo.krisha_match_log m
    JOIN dbo.krisha_objects a ON a.id = m.agent_id
    JOIN dbo.krisha_objects o ON o.id = m.owner_id
    ORDER BY m.found_at DESC`);
  return r.recordset;
}

// Ручная отметка результата: 1 — та же квартира, 0 — нет, null — снять отметку.
async function setHumanOk(logId, ok) {
  const pool = await getPool();
  await pool.request()
    .input("id", sql.BigInt, Number(logId))
    .input("ok", sql.Bit, ok == null ? null : (ok ? 1 : 0))
    .query("UPDATE dbo.krisha_match_log SET human_ok = @ok WHERE id = @id");
}

// Данные для дашборда собственника: сколько импортировано по дням (с
// разбивкой на сделку и продавца) и эффективность поиска по дням. Отдаём за
// 60 дней разом, а периоды (1/7/30/60) клиент режет сам.
async function ownerDashboard(days) {
  const pool = await getPool();
  await ensureObjects(pool);
  const d = Math.min(120, Math.max(1, Number(days) || 60));
  const imports = (await pool.request().input("d", sql.Int, d).query(`
    SELECT CONVERT(char(10), first_seen, 23) AS day, COUNT(*) AS total,
      SUM(CASE WHEN deal='sale' THEN 1 ELSE 0 END) AS sale,
      SUM(CASE WHEN deal='rent' THEN 1 ELSE 0 END) AS rent,
      SUM(CASE WHEN user_type='owner' THEN 1 ELSE 0 END) AS owner,
      SUM(CASE WHEN user_type='specialist' THEN 1 ELSE 0 END) AS specialist,
      SUM(CASE WHEN user_type IN ('company','agent') THEN 1 ELSE 0 END) AS company,
      SUM(CASE WHEN user_type='complex' THEN 1 ELSE 0 END) AS complex,
      SUM(CASE WHEN prop='flat' THEN 1 ELSE 0 END) AS flat,
      SUM(CASE WHEN prop='house' THEN 1 ELSE 0 END) AS house,
      SUM(CASE WHEN prop NOT IN ('flat','house') THEN 1 ELSE 0 END) AS other
    FROM dbo.krisha_objects
    WHERE first_seen >= DATEADD(day, -@d, SYSUTCDATETIME())
    GROUP BY CONVERT(char(10), first_seen, 23) ORDER BY day`)).recordset;
  const searched = (await pool.request().input("d", sql.Int, d).query(`
    SELECT CONVERT(char(10), searched_at, 23) AS day, COUNT(*) AS searched,
      SUM(CASE WHEN match_count > 0 THEN 1 ELSE 0 END) AS matched
    FROM dbo.krisha_objects
    WHERE searched_at IS NOT NULL AND searched_at >= DATEADD(day, -@d, SYSUTCDATETIME())
    GROUP BY CONVERT(char(10), searched_at, 23) ORDER BY day`)).recordset;
  const photos = (await pool.request().input("d", sql.Int, d).query(`
    SELECT CONVERT(char(10), found_at, 23) AS day,
      COUNT(DISTINCT CASE WHEN photo_match = 1 THEN agent_id END) AS photo_ok,
      COUNT(DISTINCT CASE WHEN human_ok = 1 THEN agent_id END) AS human_ok
    FROM dbo.krisha_match_log
    WHERE found_at >= DATEADD(day, -@d, SYSUTCDATETIME())
    GROUP BY CONVERT(char(10), found_at, 23) ORDER BY day`)).recordset;
  return { imports: imports, searched: searched, photos: photos };
}

// --- Крыша objects: телефоны хозяев ----------------------------------------

// Чем может кончиться попытка снять номер, и что с объектом делать дальше.
//  final    — объекта на Крыше больше нет, в очередь не возвращаем никогда.
//  retryMin — пауза до следующей попытки; растёт с каждым промахом
//             (retryMin × номер попытки), чтобы не долбить одну страницу.
// Любой промах — плюс один к phone_tries; после пяти объект выпадает
// насовсем, какая бы ни была причина.
const PHONE_MISS = {
  archived:  { final: true },    // объявление открывается, но снято / в архиве
  not_found: { final: true },    // страницы нет вовсе: Крыша отдаёт 404
  no_phone: { retryMin: 1440 },  // страница живая, но номера нет (только чат)
  captcha:  { retryMin: 30 },    // капча показалась и не решена
  timeout:  { retryMin: 60 },    // страница или кнопка не дождались
  error:    { retryMin: 60 },    // всё остальное
};
const PHONE_MISS_REASONS = Object.keys(PHONE_MISS);
// Состояния, после которых объект в очередь не возвращается, — списком в SQL.
const PHONE_FINAL_SQL = PHONE_MISS_REASONS.filter((k) => PHONE_MISS[k].final).map((k) => "'" + k + "'").join(", ");

// Следующий объект без сохранённого номера — один, а не пачка: плагин на
// той стороне снимает номера по одному и каждый раз спрашивает «кого дальше».
// since — нижняя граница по дате публикации (YYYY-MM-DD); от неё идём вверх,
// к сегодняшнему дню: что старее в окне — то раньше. Курсор клиенту не нужен:
// как только у объекта появился номер (или он выбыл по промахам), он сам
// выпадает из очереди, и следующий вызов отдаёт следующий. Объекты на паузе
// (phone_next_at в будущем) пропускаем — они вернутся, когда пауза выйдет.
async function nextObjectWithoutPhone(since) {
  const pool = await getPool();
  await ensureObjects(pool);
  const ready = `phones IS NULL AND created_on >= @since
        AND ISNULL(phone_tries, 0) < 5
        AND (phone_state IS NULL OR phone_state NOT IN (${PHONE_FINAL_SQL}))`;
  const now = "(phone_next_at IS NULL OR phone_next_at <= SYSUTCDATETIME())";
  const r = await pool.request()
    .input("since", sql.Date, since)
    .query(`
      SELECT TOP (1) id, title, deal, prop, city, user_type, created_on, phone_tries, phone_state
      FROM dbo.krisha_objects
      WHERE ${ready} AND ${now}
      ORDER BY created_on ASC, id ASC`);
  const c = (await pool.request()
    .input("since", sql.Date, since)
    .query(`SELECT
              SUM(CASE WHEN ${now} THEN 1 ELSE 0 END) AS ready,
              SUM(CASE WHEN ${now} THEN 0 ELSE 1 END) AS waiting
            FROM dbo.krisha_objects WHERE ${ready}`)).recordset[0];
  return { row: r.recordset[0] || null, left: c.ready || 0, waiting: c.waiting || 0 };
}

// Плагин не снял номер — записываем причину и решаем, когда объект снова
// предложить (см. PHONE_MISS). Неизвестная причина считается за error.
async function markObjectPhoneMiss(id, reason) {
  const key = PHONE_MISS[reason] ? reason : "error";
  const rule = PHONE_MISS[key];
  const pool = await getPool();
  await ensureObjects(pool);
  const r = await pool.request()
    .input("id", sql.BigInt, Number(id))
    .input("st", sql.NVarChar(20), key)
    .input("min", sql.Int, rule.retryMin || 0)
    .query(`
      UPDATE dbo.krisha_objects
      SET phone_tries = ISNULL(phone_tries, 0) + 1,
          phone_state = @st,
          phone_next_at = CASE WHEN @min > 0
            THEN DATEADD(minute, @min * (ISNULL(phone_tries, 0) + 1), SYSUTCDATETIME())
            ELSE NULL END
      OUTPUT INSERTED.phone_tries, INSERTED.phone_next_at
      WHERE id = @id`);
  const row = r.recordset[0] || {};
  const tries = row.phone_tries || 0;
  return {
    state: key, tries: tries,
    // Отдали объект насовсем: архив или исчерпаны попытки.
    final: !!rule.final || tries >= 5,
    next_at: row.phone_next_at ? new Date(row.phone_next_at).toISOString() : null,
  };
}

const rawList = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);

// Номера по объекту (цифрами 7XXXXXXXXXX).
async function objectPhonesGet(id) {
  const pool = await getPool();
  const r = await pool.request().input("id", sql.BigInt, Number(id))
    .query("SELECT phones FROM dbo.krisha_objects WHERE id = @id");
  return r.recordset.length ? rawList(r.recordset[0].phones) : [];
}

// Добавить номера к уже сохранённым (не затирая старые).
async function addObjectPhones(id, phones) {
  const pool = await getPool();
  await ensureObjects(pool);
  const cur = await objectPhonesGet(id);
  const merged = cur.slice();
  for (const p of phones || []) if (p && !merged.includes(p)) merged.push(p);
  await pool.request()
    .input("id", sql.BigInt, Number(id))
    .input("ph", sql.NVarChar(300), merged.length ? merged.join(",") : null)
    .query(`UPDATE dbo.krisha_objects
            SET phones = @ph, phones_at = SYSUTCDATETIME(),
                phone_state = CASE WHEN @ph IS NULL THEN NULL ELSE 'ok' END,
                phone_next_at = NULL
            WHERE id = @id`);
  return merged;
}

// Заменить номера целиком (пустой массив — стереть).
async function setObjectPhones(id, phones) {
  const pool = await getPool();
  await ensureObjects(pool);
  const clean = [];
  for (const p of phones || []) if (p && !clean.includes(p)) clean.push(p);
  await pool.request()
    .input("id", sql.BigInt, Number(id))
    .input("ph", sql.NVarChar(300), clean.length ? clean.join(",") : null)
    .query(`UPDATE dbo.krisha_objects
            SET phones = @ph, phones_at = SYSUTCDATETIME(),
                phone_state = CASE WHEN @ph IS NULL THEN NULL ELSE 'ok' END,
                phone_next_at = NULL
            WHERE id = @id`);
  return clean;
}

// Сводка по собранному потоку — для статуса и отчётов.
async function objectStats() {
  const pool = await getPool();
  await ensureObjects(pool);
  const r = await pool.request().query(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN deal = 'rent' THEN 1 ELSE 0 END) AS rent,
      SUM(CASE WHEN deal = 'sale' THEN 1 ELSE 0 END) AS sale,
      SUM(CASE WHEN user_type = 'owner' THEN 1 ELSE 0 END) AS owner,
      SUM(CAST(DATALENGTH(data_gz) AS BIGINT)) AS gz_bytes
    FROM dbo.krisha_objects`);
  return r.recordset[0];
}

module.exports = { instaNarimanSubscriber, instaNarimanLastOffer, instaNarimanLastOfferByName, listTextGet, portalUserByToken, portalUsers, portalUserSave, portalNewToken, portalLog, portalReveals, portalAudit, consultAdd, consultGet, consultSet, phoneSharedCount, stickyFirstPhone, listPhoneRetryLater, instaPostForReel, instaPostReel, instaCommentAnswered, instaPostItemsSet, instaPostItems, instaCommentEventNeedFollow, instaCommentEventsToRemind, instaNarimanToRemind, instaCommentEventReminded, instaSimilarPosts, instaHookLogAdd, instaCommentEventGet, instaCommentEventIgsid, instaCommentEventAsked, instaCommentEventAdd, instaCommentEventSet, instaCommentEventStats, instaPostReelKk, instaCommentEventTap, instaManualList, instaManualUpdate, instaManualPhotosClear, instaManualPhotoSet, instaManualPhotos, instaManualListing, instaManualAdd, instaManualPending, mortgageFlagsReset, listPhoneFlow, listLastNew, instaCardFactsGet, instaCardFactsSave, saveFlat, saveFlats, knownIds, flatsWithoutCard, deepenLeft, markCardMiss, places, facets, backfillMkr, flatsWithoutMkr, flatsWithoutStreet, backfillStreet, flatsNeedingPhoto, setFlatPhoto, photoStats, saveFlatPhones, replaceFlatPhones, normPhone, flatPhones, flatsWithoutPhone, markPhoneMiss,
  saveCard, card, candidatePhotoUrls, flat, findFlats, krishaStats, markPending, clearPending, pendingFlats,
  maxKnownId, saveObject, knownObjectIds, objectStats, findObjects, agentsToMatch, recordSearched, matchStats,
  saveListAdvert, listStats, listCompare, listPhoneCounts, listPhoneQueueSize, renewListLease, saveObjphoneDebug, archiveMissingList, leadsList, leadSetStatus, leadSetFav, leadSetHide, listEvDenormBackfill, leadPresets, leadPresetSave, leadPresetDel, listYearSources, listYearTodo, listYearSave, leadCopies, leadUncheckedCopies, leadSetCopyPhoto, dropKnownSticky, cleanStickyPhones,
  nextListOwnerWithoutPhone, markListPhoneMiss, listPhonesGet, addListPhones, setListPhones,
  agentsToMatchList, findListOwners, recordListSearched, logListMatch, listMatchStats, listPhotoUrls,
  listDashboard, listMatchReviewRows, setListHumanOk, dbSize, dbLoad, migrateListPhotos, saveListAdverts, saveListAdvertsAny: (rows, sweepNo) => saveListAdvertsAll(rows, sweepNo), listKeepRow, knownListIds, listMaxId, listWithoutCoords, listHistory, botLookup, usersCount, deleteUser, mortgageLeadAdd, mortgageLeads, portalSearch, instaCandidates, instaListing, instaPostReserve, instaPostFinish, instaPostByCode, instaPhotoScoresGet, instaPhotoScoreSave, instaPlacesGet, instaPlaceSave, configGet, configSet, instaNextCode, listTextSave, listTextStats, mortgageFlagSave, mortgageFlagStats, instaAccounts, instaAccountSet, instaPostAdd, instaPosts, instaPostedSince, instaPostByMedia, instaRecentMedia, instaRecentListings, instaDmAdd, instaDmMedia, instaDmStats, instaDmPrune, starsBalance, starsCredit, revealGet, revealBuy, starsRefundMark, botHistory, botFunnel,
  objectPhotos, fillAddedOn, logMatchCandidate, matchReviewRows, setHumanOk, ownerDashboard,
  nextObjectWithoutPhone, markObjectPhoneMiss, PHONE_MISS_REASONS, objectPhonesGet, addObjectPhones, setObjectPhones,
  upsertUser, logBotRequest, botStats,
  getPool, migrate, saveCall, setClinicWaSession, saveZadarmaEvent, lastZadarmaEvents, upsertPhoneCall, phoneCalls, setCallNote, listingsByPhones, outreachByPhones, outreachAdd, outreachSetStatus, agentDids, connectionString, clinicIdForCall, upsertClinic, listClinics, clinicsByOrgIds, callsForClinics, callForClinics, clinicById, saveClinicProfile, setClinicAgent, clinicByToolKey, ensureToolKey, numbersByStatus, upsertNumber, assignNumber, releaseNumber };

if (require.main === module) {
  const cmd = process.argv[2];
  (async () => {
    if (!connectionString()) {
      console.error(
        "Нет строки подключения.\n" +
          "Положите её одной строкой в файл:\n  " + CONN_FILE + "\n\n" +
          "Взять: Azure Portal → ваша база → Connection strings → ADO.NET,\n" +
          "и подставить настоящий пароль вместо {your_password}."
      );
      process.exit(1);
    }
    if (cmd === "migrate") {
      await migrate();
    } else if (cmd === "check") {
      const pool = await getPool();
      const r = await pool.request().query(
        "SELECT COUNT(*) AS всего, SUM(CASE WHEN is_booked = 1 THEN 1 ELSE 0 END) AS записей, " +
        "SUM(CASE WHEN is_urgent = 1 THEN 1 ELSE 0 END) AS срочных FROM dbo.calls"
      );
      console.log(r.recordset[0]);
    } else if (cmd === "last") {
      const pool = await getPool();
      const r = await pool.request().query(
        "SELECT TOP 10 received_at, client_name, client_phone, service, desired_time, " +
        "is_booked, is_urgent, duration_secs FROM dbo.calls ORDER BY received_at DESC"
      );
      console.table(r.recordset);
    } else {
      console.error("Команды: migrate, check, last");
      process.exit(1);
    }
    await sql.close();
  })().catch((e) => {
    console.error(String(e.message).slice(0, 300));
    process.exit(1);
  });
}
