# تشغيل الموقع على الإنترنت

المهمة 8.3 (DEC121). دليل المالك، خطوة خطوة. كل جلسة قصيرة وتقف وحدها: تستطيع التوقف بعد أي جلسة والعودة في يوم آخر.

> **لا تبدأ قبل اعتماد بنود الخطة الثمانية وتنفيذها** (`plan/task-8.3.md`، القسم 11). ما عليه علامة `[ينتظر]` هنا يتغيّر بعدها.

**قواعد:**

- الأسرار تضعها أنت في اللوحات فقط. لا تلصق أي سر في محادثة، ولا في ملف داخل المشروع، ولا في لقطة شاشة.
- احفظ كل كلمة مرور ومفتاح في **مدير كلمات المرور** لحظة ظهوره. بعض المفاتيح تظهر مرة واحدة.
- الأوامر في نافذة **PowerShell** عادية داخل مجلد المشروع، لا داخل Claude. ما تلصقه فيها لا يظهر، وهذا طبيعي.
- أسماء الأزرار من وثائق المواقع في 30 ديسمبر 2026. إن لم تجد زراً، توقف واسأل ومعك اسم الصفحة.

| الجلسة | ماذا تنهي | الوقت |
| --- | --- | --- |
| 1 | البريد المخصص، ومشروع القاعدة | 40 د |
| 2 | جداول القاعدة وكلمات مرورها | 25 د |
| 3 | الحماية وبريد الدخول | 45 د |
| 4 | التنبيهات | 10 د |
| 5 | الموقع والعامل | 50 د |
| 6 | الفحص وحساب المالك | 30 د |
| 7 | النسخ الاحتياطي | 45 د |
| 8 | تجربة التنبيه والرجوع والاسترجاع | ساعتان |
| 9 | الجولة على الجوال، ثم الفتح | ساعة |

---

## الجلسة 1: البريد والقاعدة

**البريد**

1. أنشئ حساب Gmail **جديداً للموقع**، لا بريدك الشخصي. اسمه يظهر لكل الناس، فاختره مناسباً.
2. من إعدادات حساب Google، قسم **Security**، فعّل **2-Step Verification**.
3. أبقِ هذا البريد مفتوحاً: تُسجَّل به كل الحسابات التالية، وعليه تصل التنبيهات.

**القاعدة**

4. افتح `supabase.com` وأنشئ حساباً بهذا البريد، ثم **New project**.
   - المنطقة: **Central EU (Frankfurt)**. لا تتغير بعد الإنشاء.
   - كلمة مرور القاعدة: طويلة، من **حروف إنجليزية وأرقام فقط**. احفظها.
5. انتظر حتى يصير المشروع جاهزاً (دقائق).
6. افتح **Database** ثم **Settings** ثم **SSL Configuration**:
   - فعّل **Enforce SSL on incoming connections**.
   - اضغط زر تنزيل الشهادة. يُحفظ ملف آخره `.crt`. هذا الملف **ليس سراً**.

✅ **ترى:** مشروعاً يعمل، وملف شهادة في مجلد التنزيلات.

---

## الجلسة 2: الجداول وكلمات المرور

1. من زر **Connect** أعلى الصفحة انسخ رابط **Session pooler**. ضع كلمة مرور القاعدة مكان `[YOUR-PASSWORD]`. احفظ الرابط الكامل باسم «رابط postgres».
2. في PowerShell الصق هذه الأسطر. يسألك أولاً عن ملف الشهادة (الصق مساره)، ثم عن رابط postgres:

   ```powershell
   $env:PGSSLMODE = "verify-full"
   $env:PGSSLROOTCERT = (Read-Host "Certificate file").Trim('"')
   $db = Read-Host "Database address"
   pnpm --filter "@souq/db" exec supabase db push --db-url $db
   Remove-Variable db; Remove-Item Env:PGSSLMODE, Env:PGSSLROOTCERT
   ```

   يعرض قائمة الهجرات ويسأل `[Y/n]`. اكتب `y`.

   ✅ **ترى:** `Finished supabase db push`. إن ظهر خطأ فيه `souq_backup` أو `permission denied`: **توقف واسأل.** لا تجرّب حلاً.

3. ولّد ثلاث كلمات مرور من حروف وأرقام، واحفظ كلاً باسمها: `souq_web` و`souq_worker` و`souq_backup`.
4. في Supabase افتح **SQL Editor**، والصق الأسطر بعد تبديل القيم، ثم **Run**:

   ```sql
   alter role souq_web with password 'الأولى';
   alter role souq_worker with password 'الثانية';
   alter role souq_backup with password 'الثالثة';
   ```

5. **احذف هذا الاستعلام من SQL Editor**، لأن اللوحة قد تحفظه وفيه كلمات المرور.
6. اصنع ثلاثة روابط من «رابط postgres»: بدّل `postgres.` في أوله باسم الدور وبعده نقطة، وبدّل كلمة المرور بكلمته. مثال أول الرابط: `postgresql://souq_web.` ثم رقم المشروع. احفظها باسم «رابط الموقع» و«رابط العامل» و«رابط النسخ».

---

## الجلسة 3: الحماية وبريد الدخول

**Turnstile (التحقق من الزائر)**

1. افتح `dash.cloudflare.com` وأنشئ حساباً بالبريد المخصص، ثم **Turnstile** ثم **Add widget**.
   - الاسم: أي اسم. الوضع: **Managed**.
   - اسم الموقع (Hostname): اكتب `localhost` الآن. نبدّله في الجلسة 5.
2. احفظ **Site key** (عام) و**Secret key** (سر).
3. في Supabase: **Authentication** ثم **Attack Protection**. فعّل **Enable CAPTCHA protection**، واختر **Turnstile**، والصق **Secret key**، ثم **Save**.

**كلمة مرور لإرسال البريد**

4. في حساب Google المخصص افتح `myaccount.google.com/apppasswords`. أنشئ كلمة مرور تطبيق باسم «Supabase». تظهر 16 حرفاً مرة واحدة. احفظها بلا مسافات.
5. في Supabase: **Authentication** ثم **Emails** ثم **SMTP Settings**، وفعّل **Custom SMTP**:

   | الخانة | القيمة |
   | --- | --- |
   | Sender email | بريد Gmail المخصص |
   | Sender name | `سوق الجامعة` |
   | Host | `smtp.gmail.com` |
   | Port | `465` |
   | Minimum interval per user | `60` |
   | Username | بريد Gmail المخصص |
   | Password | الستة عشر حرفاً |

   > إن غيّرت كلمة مرور Google لاحقاً، تتوقف كلمة التطبيق ويتوقف بريد الدخول. أعد الخطوتين 4 و5.

**القوالب العربية**

6. في **Authentication** ثم **Emails** ثم **Templates**. لكل سطر: افتح القالب، واكتب العنوان، وامسح ما في صندوق Body، والصق **كل** محتوى الملف من مجلد `packages/db/supabase/templates`، ثم **Save**:

   | القالب في Supabase | العنوان (Subject) | الملف |
   | --- | --- | --- |
   | Confirm signup | `أكّد بريدك في سوق الجامعة` | `confirmation.html` |
   | Magic link | `استرجاع حسابك في سوق الجامعة` | `magic_link.html` |
   | Change email address | `أكّد تغيير بريدك في سوق الجامعة` | `email_change.html` |
   | Reset password | `استعادة كلمة المرور في سوق الجامعة` | `recovery.html` |
   | Password changed (فعّله) | `تغيّرت كلمة مرورك في سوق الجامعة` | `password_changed_notification.html` |
   | Email address changed (فعّله) | `تغيّر بريد حسابك في سوق الجامعة` | `email_changed_notification.html` |

**إعدادات الدخول**

7. **Authentication** ثم **Sign In / Providers** ثم **Email**:

   | الإعداد | القيمة |
   | --- | --- |
   | Allow new users to sign up | مفعّل |
   | Confirm email | **مطفأ** |
   | Secure email change | مفعّل |
   | Secure password change | مفعّل |
   | Minimum password length | `8` |
   | Email OTP expiration | `3600` |
   | Allow anonymous sign-ins، وManual linking | مطفآن |

8. **Authentication** ثم **Rate Limits**:

   | الحد | القيمة |
   | --- | --- |
   | Sending emails | `30` في الساعة |
   | Sign ups and sign ins | `300` كل 5 دقائق |
   | Token verifications | `300` كل 5 دقائق |
   | Token refreshes | `1500` كل 5 دقائق |

   السبب: Supabase يرى كل الزوار بعنوان خادمنا، فالرقم سقف للموقع كله. حد كل زائر عندنا نحن.

9. **Authentication** ثم **Audit Logs**: أطفئ **Write audit logs to the database**.
10. **Project Settings** ثم **JWT Keys**: فعّل مفاتيح التوقيع الجديدة (**JWT Signing Keys**)، واجعل مدة الرمز (Access token expiry) `600` ثانية. **لا تلغِ** المفتاح القديم (**Legacy JWT Secret**). انسخه واحفظه: المحادثة الفورية تحتاجه.
11. **Realtime** ثم **Settings**: أطفئ **Allow public access**.
12. **Project Settings** ثم **API Keys**: احفظ **Publishable key** (عام). ثم أنشئ مفتاحين سريين (**Secret keys**)، واحداً باسم `web` وآخر باسم `worker`، واحفظهما.

---

## الجلسة 4: التنبيهات

1. افتح `healthchecks.io` وأنشئ حساباً بالبريد المخصص.
2. أنشئ ثلاثة فحوص (**Add Check**)، نوع الجدول **Simple**:

   | الاسم | Period | Grace Time |
   | --- | --- | --- |
   | الموقع والعامل | 5 minutes | 10 minutes |
   | يحتاج نظرك | 1 day | 6 hours |
   | النسخة الاحتياطية | 1 day | 6 hours |

3. احفظ رابط كل فحص (يبدأ بـ `https://hc-ping.com/`).
4. من **Integrations** تأكد أن البريد المخصص هو الذي يستقبل.
5. **على جوالك** أضف حساب Gmail المخصص وفعّل إشعاراته، وإلا لن ترى التنبيه.

---

## الجلسة 5: الموقع والعامل

> **هذه الجلسة تبدأ عدّاد رصيد البداية:** 5 دولارات و30 يوماً. لا تبدأها حتى تنتهي من 1 إلى 4.

**قيمتان تولّدهما أولاً.** شغّل هذا السطر مرتين، واحفظ الناتجين باسم `APP_SECRET` و`PROBE_TOKEN`:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

**خدمة الموقع**

1. افتح `railway.com` وادخل بحساب GitHub. إن طلب منك بطاقة أو قال إن الحساب محدود (Limited): **توقف واسأل.**
2. **New Project** ثم **GitHub Repo**، واختر `souqjamia1`. أعطه صلاحية هذا المستودع وحده. إن بدأ بناءً وفشل، فهذا متوقع: القيم لم توضع بعد.
3. سمّ الخدمة `web`. من **Settings**:
   - **Source**: الفرع `main`، ثم أوقف النشر التلقائي (**Disable** عند Automatic deployments).
   - **Region**: **EU West (Amsterdam)**.
   - **Networking** ثم **Generate Domain**، والمنفذ `3000`. يظهر عنوان آخره `.up.railway.app`. احفظه: هذا **عنوان الموقع**.
   - **Deploy** ثم **Healthcheck Path**: `/healthz`.
   - **Serverless**: مطفأ.
4. من تبويب **Variables** ثم **RAW Editor** الصق هذا، وضع كل قيمة بعد `=`:

   ```
   RAILWAY_DOCKERFILE_PATH=ops/railway/web.Dockerfile
   PORT=3000
   APP_ENV=staging
   APP_ORIGIN=
   NEXT_PUBLIC_SUPABASE_URL=
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
   NEXT_PUBLIC_TURNSTILE_SITE_KEY=
   EMAIL_CONFIRMATION_REQUIRED=false
   APP_SECRET=
   PROBE_TOKEN=
   TRUSTED_PROXY_HOPS=1
   CONTACT_EMAIL=
   SUPABASE_SECRET_KEY=
   SUPABASE_JWT_SECRET=
   DATABASE_URL=
   ```

   | المتغير | من أين |
   | --- | --- |
   | `APP_ORIGIN` | عنوان الموقع، يبدأ بـ `https://` و**بلا** `/` في آخره |
   | `NEXT_PUBLIC_SUPABASE_URL` | Project URL من Supabase |
   | `CONTACT_EMAIL` | البريد المخصص |
   | `SUPABASE_SECRET_KEY` | المفتاح السري الذي اسمه `web` |
   | `SUPABASE_JWT_SECRET` | Legacy JWT Secret |
   | `DATABASE_URL` | **رابط الموقع** (`souq_web`) |

5. ثم **New Variable** باسم `DATABASE_CA_CERT`: افتح ملف `.crt` ببرنامج المفكرة، وانسخه كله، والصقه في القيمة.
6. لكل سر من هذه: النقاط الثلاث ثم **Seal**: `APP_SECRET` و`PROBE_TOKEN` و`SUPABASE_SECRET_KEY` و`SUPABASE_JWT_SECRET` و`DATABASE_URL`. بعدها لا يستطيع أحد قراءتها، ولا أنت، فتأكد أنها محفوظة عندك.

**خدمة العامل**

7. في المشروع نفسه **New** ثم **GitHub Repo**، والمستودع نفسه. سمّها `worker`. نفس إعدادات Source وRegion وServerless. **بلا** عنوان ولا Healthcheck. ومن **Deploy** ثم **Restart Policy**: `On Failure`، والعدد `10`.
8. من **RAW Editor**:

   ```
   RAILWAY_DOCKERFILE_PATH=ops/railway/worker.Dockerfile
   APP_ENV=staging
   APP_ORIGIN=
   CONTACT_EMAIL=
   SUPABASE_URL=
   SUPABASE_PUBLISHABLE_KEY=
   SUPABASE_SECRET_KEY=
   DATABASE_URL=
   HEALTHCHECK_WORKER_URL=
   HEALTHCHECK_ATTENTION_URL=
   RETENTION_MODE=count
   ```

   - `SUPABASE_SECRET_KEY`: المفتاح الذي اسمه `worker`. و`DATABASE_URL`: **رابط العامل**.
   - الرابطان الأخيران: فحصا «الموقع والعامل» و«يحتاج نظرك».
   - أضف `DATABASE_CA_CERT` كما في الخطوة 5، ثم **Seal** للأسرار.
   - `[ينتظر]` إعداد إيقاف بريد العامل، بعد اعتماد البند 4 في الخطة. بدونه لا يبدأ العامل.

**التشغيل**

9. في Turnstile بدّل `localhost` بعنوان الموقع **بلا** `https://`.
10. في Supabase: **Authentication** ثم **URL Configuration**. **Site URL** = عنوان الموقع. واترك Redirect URLs فارغة.
11. في Railway راجع التغييرات المعلّقة واضغط **Deploy**. أول بناء يأخذ دقائق.

✅ **ترى:** الخدمتين بعلامة **Active**. وفي سجل العامل (**View Logs**) السطر `worker.started`. وفي Healthchecks يصير فحص «الموقع والعامل» أخضر. والموقع يفتح.

❌ **إن فشل:** اقرأ آخر سطر أحمر في السجل.

| السطر | المعنى |
| --- | --- |
| `Invalid or missing environment variables` | يذكر أسماء المتغيرات الناقصة أو الخاطئة |
| `captcha_unverified` | تحقق Turnstile غير مفعّل في Supabase (الجلسة 3، الخطوة 3) |
| `password authentication failed` | كلمة مرور الدور في `DATABASE_URL` خطأ |
| `certificate` أو `altnames` | ملف الشهادة ليس لهذا المشروع. نزّله من جديد |

---

## الجلسة 6: الفحص وحساب المالك

1. سجّل حسابك في الموقع كأي عضو، بالبريد المخصص.
2. اجعله مالكاً:

   ```powershell
   pnpm admin:bootstrap-owner --hosted
   ```

3. في Supabase: صورة حسابك ثم **Account** ثم **Access Tokens** ثم **Generate new token**. اختر أقصر مدة. يقرأ به الفحص إعدادات اللوحة بدلاً منك.
4. شغّل الفحص:

   ```powershell
   pnpm hosted:check
   ```

   يسأل عن: رابط postgres، وملف الشهادة، وProject URL، وPublishable key، وJWT Secret، ورمز الوصول، وعنوان الموقع، و`PROBE_TOKEN`.

   ✅ **ترى:** «كل شيء سليم».

   | سطر «فشل» | ماذا تفعل |
   | --- | --- |
   | `TRUSTED_PROXY_HOPS` | في خدمة `web` جرّب `2` ثم `3`، ومع كل مرة **Deploy** ثم أعد الفحص |
   | إعدادات الدخول والبريد | يذكر اسم الإعداد. راجع جدوله في الجلسة 3 |
   | Realtime يقبل توقيعنا | تأكد من Legacy JWT Secret. إن كان صحيحاً: **توقف واسأل** |
   | العامل ينفّذ مهامه | انتظر 20 دقيقة وأعد |
   | غيرها | انسخ السطر واسأل. ليس فيه أي سر |

5. **احذف رمز الوصول** من صفحة Access Tokens.
6. اترك العامل يوماً، ثم افتح سجله وابحث عن `retention.type`. الأرقام `due` صفر أو قريبة منه لأن الموقع جديد. ثم غيّر `RETENTION_MODE` إلى `delete` واضغط **Deploy**. **هذا شرط قبل الفتح.**

   ✅ **ترى:** في السطر `worker.started`: `"retention_mode":"delete"`.

---

## الجلسة 7: النسخ الاحتياطي

اتبع القسم 1 في [`backup.md`](backup.md). كلمة مرور `souq_backup` جاهزة من الجلسة 2، والفحص الثالث من الجلسة 4.

✅ **ترى:** `backup.done`، ثم `OK` من `pnpm backup:verify` **مرتين**، مرة بكل مفتاح. وتأكد من قاعدتي Lifecycle في B2.

اكتب في تقويمك موعداً **بعد 7 أيام**: افتح B2 وتأكد أن أول ملف في `db/` اختفى فعلاً.

---

## الجلسة 8: التجارب الثلاث

**التنبيه**

1. أوقف خدمة `worker` من Railway (النقاط الثلاث عند النشر ثم **Remove**). خلال ربع ساعة يصلك بريد. شغّلها من جديد، فيصلك بريد أنها عادت.
2. في Healthchecks افتح فحص «يحتاج نظرك» واضغط **Ping Now** بعد إضافة `/fail` لرابطه في المتصفح. يصلك بريد. ثم افتح الرابط بلا `/fail` ليعود أخضر.
3. في المستودع الخاص بدّل `BACKUP_SINCE` بتاريخ قبل أسبوع، وشغّل النسخة. تفشل بـ `PREVIOUS_MISSING` ويصلك بريد. **أعد القيمة**، وشغّلها حتى تنجح.

**الرجوع**

4. في خدمة `web`: **Deployments**. اضغط **Redeploy** ليصير عندك نشران، ثم النقاط الثلاث عند السابق ثم **Rollback**. تأكد أن الموقع يفتح.

**الاسترجاع**

5. اتبع [`restore.md`](restore.md) إلى مشروع Supabase ثانٍ، حتى الخطوة 12 وفيها الحذف المستحق صفر. سجّل المدة هناك، ثم احذف المشروع الثاني.

---

## الجلسة 9: الجولة ثم الفتح

بجوالك وبحسابين (واحد على الجوال وواحد على الحاسب). ضع علامة على كل سطر:

- [ ] تسجيل حساب جديد، والموافقة على الشروط
- [ ] إعلان بثلاث صور من كاميرا الجوال، والصور تظهر خلال دقيقة
- [ ] البحث عن الإعلان وفتحه من الحساب الثاني، ثم المفضلة
- [ ] محادثة: رسالة تظهر عند الآخر **بلا تحديث**، ثم صورة
- [ ] عرض سعر، ثم قبوله
- [ ] بيعة، ثم تأكيدها من الطرف الآخر، ثم تقييم
- [ ] بلاغ، ثم قرار من لوحة الإدارة
- [ ] «نسيت كلمة المرور»: تصل الرسالة **بالعربية** ويعمل رابطها. انظر في البريد المزعج أيضاً
- [ ] تغيير البريد: رسالتان، ورسالة بعد الاكتمال
- [ ] طلب حذف الحساب الثاني، ثم استرجاعه برابط البريد
- [ ] صفحات الشروط والخصوصية وبريد التواصل صحيح فيها
- [ ] رسالة إلى بريد التواصل من بريد آخر تصل

ثم راجع جدول شروط التجربة المغلقة في `plan/phase-1.md`. إن اكتمل، أرسل العنوان لمن تعرفهم.

---

## نشر نسخة جديدة لاحقاً

1. تأكد أن CI أخضر على `main`.
2. **إن كان في النسخة هجرة:** شغّل Backup يدوياً وانتظر `backup.done`، ثم الخطوة 2 من الجلسة 2.
3. في Railway، للعامل ثم الموقع: `Ctrl+K` ثم **Deploy Latest Commit**.
4. افتح الموقع، ثم `pnpm hosted:check`.
5. غيّر رقم الـ commit في `backup.yml` بالمستودع الخاص إلى الجديد.

## الرجوع إلى النسخة السابقة

| ما الذي خرب؟ | ماذا تفعل |
| --- | --- |
| الكود | **Deployments** ثم النقاط الثلاث عند السابق ثم **Rollback**، للموقع والعامل معاً |
| الكود، ولا يظهر Rollback (مضت 24 ساعة) | **Redeploy** عند النشر القديم. يُبنى من جديد |
| هجرة قاعدة | ارجع بالكود فقط. لا تعكس الهجرة. ثم اطلب هجرة إصلاح |
| البيانات نفسها | [`restore.md`](restore.md) |
| خطر جارٍ، مثل تسريب | أوقف الخدمتين أولاً (**Remove**)، ثم اطلب المساعدة |

الرجوع يعيد **القيم السرية القديمة** أيضاً. إن غيّرت سراً بعد ذلك النشر، ضع الجديد مرة أخرى.

## إن خلص الرصيد، أو انتقلت للمدفوع أو لدومين

- **خلص الرصيد:** يتوقف الموقع والعامل فقط. القاعدة والصور في Supabase، والنسخ في B2، ولا يُمس شيء منها.
- **الانتقال إلى Hobby:** من صفحة الخطة في Railway، ثم سقف الاستعمال 10 دولارات (Usage Limits)، ثم **Deploy** للخدمتين. تأكد أن عنوان الموقع لم يتغير، وأن القيم موجودة. إن اختفت، ضعها من مدير كلمات المرور.
- **إن تغيّر العنوان أو اشتريت دوميناً:** غيّر `APP_ORIGIN` في الخدمتين، و**Site URL** في Supabase، واسم الموقع في Turnstile، ثم **Deploy** و`pnpm hosted:check`. الجميع يسجّل الدخول من جديد، والحسابات والبيانات كما هي.
