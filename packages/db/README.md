# @souq/db

هجرات SQL، والقيود، وسياسات RLS، ودوال Postgres، والبيانات التجريبية.

- إعداد Supabase المحلي في المهمة 1.4: `supabase/config.toml` وقوالب البريد العربية.
- خط الأساس الأمني في المهمة 2.1 (SEC02، DEC36): `supabase/migrations/` وتفاصيله في `plan/task-2.1.md`.
- جداول الهوية والحارس في المهمة 2.2: تفاصيلها في `plan/task-2.2.md`.
- البيانات المرجعية في المهمة 2.3: `plan/task-2.3.md`، وطريقة إضافة فئة في `ops/runbooks/reference-data.md`.
- البنية التحتية في المهمة 2.4: `plan/task-2.4.md`، وDEC70.
- دوال العامل الخلفي في المهمة 2.5: `plan/task-2.5.md`، وDEC71.
- اتصال خادم Next.js والحراس في المهمة 3.1: `plan/task-3.1.md`، وDEC72 وDEC73.
- التسجيل والإقرار بالسياسات في المهمة 3.2: `plan/task-3.2.md`، وDEC74.
- التأكيد المزدوج لتغيير البريد في المهمة 3.6: `plan/task-3.6.md`، وDEC79، وفحص الترقية في `ops/runbooks/supabase-upgrade.md`.

## قواعد كتابة الهجرات

- **للأمام فقط، ولا تُعدَّل بعد الدمج.** `pnpm check:migrations` في CI يرفض تعديل هجرة مدموجة أو حذفها، ويطلب أن يأتي رقم الهجرة الجديدة الزمني بعد آخر هجرة مدموجة.
- **الاسم:** `<YYYYMMDDHHMMSS>_<snake_case>.sql`، ومعرّفات المواصفات في الاسم أو أول تعليق.
- **كل تغيير في القاعدة عبر هجرة،** لا من Studio. الفحص الشامل يرفض أي كائن في `public` أو `app` لا يملكه `postgres`.
- **المحارف الخاصة** (العربية الخاصة والمسافات غير العادية والمحارف غير المرئية) تُكتب بتسلسلات هروب `U&'\0640'`، لا بنفسها.
- **الصلاحيات صريحة دائماً.** الصلاحيات الافتراضية لا تعطي `anon` ولا `authenticated` ولا `service_role` شيئاً على الكائنات الجديدة.

## الجداول

- **RLS مفعّلة على كل جدول** في `public` و`app`.
- **لا كتابة مباشرة:** لا INSERT ولا UPDATE ولا DELETE ولا TRUNCATE ولا REFERENCES ولا TRIGGER ولا MAINTAIN لـ `anon` أو `authenticated` أو `service_role` أو `souq_web` أو `souq_worker`.
- **القراءة:** `anon` و`authenticated` فقط، حين تمنح الشريحة SELECT صراحة، وتحكمها RLS.
- **view:** بـ `security_invoker = true` دائماً. لا materialized view ولا foreign table في `public`.
- **الوقت:** القيم الافتراضية لأعمدة الوقت `app.app_now()`، لا `now()`.

## دوال `app`

- **دالة مدخل** يستدعيها خادم Next.js أو العامل:
  - `security definer` ومالكها `postgres`، و`set search_path = ''`، وكل اسم مؤهل بالـ schema (`public.listing`، `pg_catalog.now()`).
  - بلا SQL ديناميكي.
  - تبدأ بـ `app.actor_id()` إن كانت لعضو، ثم تعيد فحص الجلسة والملكية والحظر وحالة الحساب.
  - EXECUTE يُمنح صراحة لدور واحد فقط: `souq_web` لدوال الأعضاء، أو `souq_worker` لدوال المهام الخلفية.
- **دالة داخلية:** `set search_path = ''`، وبلا أي منح، فلا يستدعيها إلا دالة مدخل.
- **الأخطاء:** `perform app.raise_api_error('STATE_CONFLICT')`، أو مع الحقل وقاعدته: `perform app.raise_api_error('VALIDATION_FAILED', 'title', 'too_small')`. الرمز من `ErrorCode` في العقد، والخطأ بـ SQLSTATE `SJ001`.
- **الوقت:** `app.app_now()` فقط. الاختبارات تستبدلها محلياً بساعة اختبار.
- **النص:** `app.normalize_text()` لحدود الطول (NFC والقص، مثل `normalizeText` في `packages/domain`). و`app.search_normalize()` لنسخة البحث فقط (DEC67).

## الهوية (المهمة 2.2)

- **`profile.id` = معرّف حساب الدخول عند الإنشاء.** سياسات RLS تكتب `owner_id = (select auth.uid())` مباشرة.
- **لا CASCADE من `auth.users`:** المفتاح الوحيد إليه `profile.auth_user_id` بـ `ON DELETE SET NULL`، فيبقى الملف معرّفاً مستعاراً (RET06).
- **`hidden_from_public` لا تكتبه أي دالة:** يُشتق بمُشغّل على `account_control` في نفس المعاملة، وفحص مؤجّل عند الالتزام يرفض أي اختلاف. دوال الإيقاف والحظر والحذف تغيّر `account_control` فقط.
- **محتوى عام لحساب مقيّد:** سياسات الجداول القادمة تقرأ `profile` العام (الصف المخفي لا يظهر لغير صاحبه)، فلا تحتاج قراءة `account_control`.
- **صلاحيات الأعمدة:** كل SELECT بقائمة أعمدة صريحة. عمود جديد لا يقرؤه أحد حتى يُمنح، واختبار `identity.test.ts` يحدد القائمة المسموحة لكل جدول.
- **دالة كتابة للعضو تبدأ بـ `app.assert_active_member()`،** لا بـ `app.actor_id()` وحدها. ترجع معرّف العضو بعد فحص الجلسة والحذف والتقييد والبريد والإقرار، وتقفل صف `account_control` بـ FOR SHARE.

## البيانات المرجعية (المهمة 2.3)

- **الفئات السبع في الهجرة،** والكليات ونسخ السياسات التجريبية (لا نقاط لقاء منذ DEC96) في `supabase/seed.sql` فقط. لا يصل `seed.sql` لأي قاعدة مستضافة.
- **قيمة مستخدمة لا تُحذف:** كل جدول يشير إلى قائمة مرجعية يضع مفتاحاً أجنبياً عادياً (بلا CASCADE)، والتعطيل بـ `is_active`.
- **التسميات فريدة بعد `app.search_normalize`** (DEC67)، بفهرس فريد على التعبير نفسه.
- **الصفوف المعطّلة تُقرأ،** وقوائم الاختيار تصفّي `is_active`.

## أدوات دوال الكتابة (المهمة 2.4)

الجداول الداخلية (`idempotency_record` و`rate_limit_bucket` و`audit_event` و`job`) في `app`، فلا تنكشف عبر REST أبداً. دالة مدخل للعضو تستعمل الأدوات بهذا الترتيب داخل معاملتها:

```sql
v_member := app.assert_active_member();
v_prior := app.idempotency_claim('POST /api/listings', p_key, p_input);
if v_prior is not null then return v_prior; end if;
perform app.rate_limit_take('RL05:hour', pg_catalog.sha256(pg_catalog.convert_to(v_member::text, 'UTF8')), 5, '1 hour');
-- ... العمل نفسه ...
perform app.notify(v_seller, 'offer.received', 'offer', v_offer_id, 'offer.received:' || v_offer_id);
perform app.audit('listing.publish', 'listing', v_listing_id);
perform app.idempotency_complete('POST /api/listings', p_key, v_result);
```

- **حدود النجاح** بـ `app.rate_limit_take` داخل المعاملة: تُلغى زيادتها إن فشلت العملية.
- **حدود الفشل والمحاولات** (DEC70) بـ `app.rate_limit_hit` من الخادم، على اتصال منفصل وفي معاملة خاصة بها، بعد المحاولة. و`app.rate_limit_check` للفحص قبلها بلا زيادة. كلتاهما لـ `souq_web` فقط.
- **النافذة** يجب أن تقسم اليوم (دقيقة، 10 دقائق، ساعة، يوم...)، فتبدأ النوافذ عند منتصف الليل UTC.
- **التدقيق** لا يُعدَّل ولا يُحذف. الحذف فقط عبر `app.purge_audit_events` لـ `souq_worker`، للصفوف الأقدم من 730 يوماً.
- **المهام والإشعارات** تُنشأ في نفس المعاملة، فإن أُلغيت لم يبقَ منها شيء. ونفس `dedupe_key` يرجع الموجود.
- **الإشعار بلا رابط مخزّن:** الخادم يحسبه من `context_type` و`context_id`.

## دوال العامل الخلفي (المهمة 2.5)

`20261119130000_worker_jobs.sql`. كلها دوال مدخل لـ `souq_worker` وحده، إلا فحص الطابور لـ `souq_web`:

| الدالة | العمل |
| --- | --- |
| `app.claim_jobs(kinds, limit)` | تأخذ المستحق من الأنواع المعطاة بـ `SKIP LOCKED`، بحجز 5 دقائق، وتعدّ المحاولة عند الأخذ |
| `app.complete_job(id, attempt)` | `done`، فقط إذا كانت المحاولة ما زالت صاحبة المهمة |
| `app.fail_job(id, attempt, code, retryable)` | إعادة بعد 1 ثم 5 و15 ثم 60 دقيقة (OPS03)، أو `dead` للخطأ الدائم والمحاولة العاشرة |
| `app.reap_expired_jobs()` | `dead` بالرمز `LEASE_EXPIRED` لمهمة انتهى حجزها في محاولتها الأخيرة |
| `app.schedule_job(kind, every)` | مهمة واحدة لكل فترة UTC ثابتة تقسم اليوم، بمفتاح `schedule:<kind>:<بداية الفترة>` |
| `app.job_queue_health()` | لـ `souq_web`: عمر أقدم مهمة مستحقة، وعدد الميتة في 24 ساعة. أرقام فقط |

- **مرة واحدة على الأقل (DEC71):** المهمة قد تُنفَّذ مرتين، فكل معالج آمن للتكرار. دالة `app` يستدعيها معالج تمنع التكرار بمفتاح `dedupe_key`، أو تفحص الحالة قبل الانتقال.
- **مهمة جديدة من دالة عمل:** `app.enqueue_job('<kind>', ...)` في نفس المعاملة، ومعالجها في `apps/worker/src/registry.ts`. اختبار `worker-registry` يفشل إن وُجد نوع في الهجرات بلا معالج.
- **حدود زمن الدور:** 30 ثانية للاستعلام، و60 للمعاملة الخاملة، تُطبَّق حين يدخل `souq_worker` بنفسه.
- **كلمة مرور الدور** لا تُكتب في هجرة. محلياً يضعها `pnpm env:local`، و`pnpm db:reset` يمسحها.

## خادم Next.js (المهمة 3.1)

`20261119140000_web_session.sql`، وتفاصيله في `plan/task-3.1.md`:

| الدالة | العمل |
| --- | --- |
| `app.session_context()` | لـ `souq_web`: الجلسة الحية وحالة الحساب والاسم والأدوار في استعلام واحد، لحراس القراءة في الخادم. `UNAUTHENTICATED` بنفس شروط `assert_active_member` |
| `app.assert_active_member()` | استُبدلت: بعد فحص الجلسة الحية ترفض الجلسة المحدودة بـ `RECOVERY_SESSION_ONLY` (DEC73) |
| `app.limited_session()` | داخلية: الجلسة ليس في `amr` لها `password` (رابط الاستعادة يعطي `otp` فقط) |

- **الهوية من الخادم:** `withActor` في `apps/web/lib/db/app-client.ts` يضبط `request.jwt.claims` و`app.trace_id` للمعاملة فقط، بعد تحقق `getClaims` من التوقيع. دالة مدخل للعضو لا تقرأ الهوية من غير `app.actor_id()`.
- **DEC72:** الخادم يعيد المعاملة كلها حتى 3 مرات عند `40001` و`40P01`. فدالة المدخل تُكتب لتُعاد من أولها: كل أثرها داخل المعاملة، ومفتاح منع التكرار نفسه في كل محاولة.
- **دالة مُشغّل تقرأ جدولاً تكون `security definer`** بلا منح. المُشغّل المؤجّل (`deferrable`) يعمل عند الالتزام بدور الجلسة، أي `souq_web`، خارج دالة المدخل، و`souq_web` لا يقرأ أي جدول. هكذا ظهر خلل `app.check_idempotency_completed()` من 2.4 وأُصلح هنا.
- **حدود زمن `souq_web`:** 5 ثوانٍ للاستعلام، و3 لانتظار القفل، و15 للمعاملة الخاملة، حين يدخل الدور بنفسه.
- **كلمة مرور `souq_web`** لا تُكتب في هجرة. محلياً يضعها `pnpm env:local`، و`pnpm db:reset` يمسحها.

## التسجيل والإقرار بالسياسات (المهمة 3.2)

`20261120090000_signup.sql`، وتفاصيله في `plan/task-3.2.md`:

| الدالة | العمل |
| --- | --- |
| `app.create_profile_for_auth_user()` | استُبدلت (المُشغّل على `auth.users`): تقرأ من بيانات التسجيل الاسم و`terms_version` و`privacy_version` و`college_id`، وتكتب الملف والإقرارين والكلية وصف تفضيلات البريد في معاملة إنشاء الحساب. نسخة غير الحالية، أو كلية غير نشطة: يُرفض التسجيل كله |
| `app.current_policies()` | لـ `souq_web` (API114): النسخة السارية لكل نوع سياسة، بنفس اختيار `app.current_policy_version()` |
| `app.active_colleges()` | لـ `souq_web`: الكليات النشطة بترتيب العرض، لصفحة التسجيل |
| `app.acknowledge_policies(terms, privacy)` | لـ `souq_web` (API119، DEC69): جلسة حية عادية بأي حالة حساب. نسخة غير الحالية `STATE_CONFLICT`، والتكرار بلا صف جديد |
| `app.assert_live_session()` | داخلية: الجلسة الحية بلا الجلسة المحدودة (DEC73)، لمستوى الوصول `session` |

- **أي إنشاء لحساب دخول يرسل النسختين الحاليتين** في بيانات المستخدم (`data` في التسجيل، و`generate_link` و`admin.createUser`)، وإلا رفضه المُشغّل. أداة الاختبارات `signupData()` في `tests/integration/_harness/users.ts`، وسكربت تهيئة المالك في 7.1 يحتاجها أيضاً.
- **دالة تستبدل دالة سابقة تبدأ من آخر نسخة لها،** لا من أول هجرة: المُشغّل عُرّف في 2.2، ثم استُبدل في 2.4 بصف التفضيلات، ثم هنا. اختبار «every profile has its preference row» كشف ذلك أثناء التنفيذ.

## القراءة من الخادم والحساب (المهمة 3.5، DEC77 وDEC78)

`20261121090000_account_profile.sql`، وتفاصيله في `plan/task-3.5.md`:

| الدالة | العمل |
| --- | --- |
| `app.me()` | لـ `souq_web` (API015، DEC58): حقول الحساب الخاصة لعضو الجلسة، ومنها البريد وMFA من `auth`. أي جلسة حية عادية بأي حالة حساب، والجلسة المحدودة `RECOVERY_SESSION_ONLY`. تبني على `app.session_context()` فلا يتكرر فحص الجلسة |
| `app.update_profile(expected_version, patch)` | لـ `souq_web` (API016): الاسم والكلية، و`avatar_id` بمعرّف `unknown` حتى 4.7، و`locale` = `ar` فقط. أي مفتاح آخر `BAD_REQUEST`، والنسخة القديمة `STATE_CONFLICT` دائماً. الكلية الحالية تبقى ولو عُطّلت. طلب بلا تغيير يرجع النسخة نفسها بلا عدّ ولا تدقيق. حد DEC78 بـ `app.rate_limit_take('DEC78:hour', ...)`، وتدقيق `profile.update` بأسماء الحقول فقط |

**قاعدة القراءة من الخادم (DEC77):** خادم Next.js لا يقرأ عبر PostgREST، بل بدوال قراءة في `app`:
- **دالة القراءة** = دالة في `app` بصفة `stable` أو `immutable` ينفّذها دور خادم. `security definer` لدور واحد، كباقي دوال المدخل.
- **أعمدة مسماة فقط:** `returns table (...)` أو قيمة مفردة، لا صف جدول كاملاً. لا `select *` ولا `alias.*` ولا `row_to_json` ولا `to_jsonb`/`json_agg` على اسم مجرد، ولو في تعليق. والخادم يسمّي الأعمدة عند قراءتها أيضاً.
- **الظهور** بنفس دوال schema `rls` التي تستعملها السياسات. `auth.uid()` يعمل لأن `withActor` يضبط `request.jwt.claims`.
- **مصفوفة صلاحيات القراءة:** كل دالة قراءة مسجّلة في `tests/integration/_harness/read-matrix.ts` بعنوان اختبار طرف ثالث وعنوان اختبار زائر، والعنوانان موجودان حرفياً في ملف تكامل. الفحص الشامل يفشل بالقواعد `read_function_unregistered` و`read_function_untested` و`read_matrix_stale` و`read_function_whole_row`.
- **RLS تبقى مفعّلة** على كل جدول، لقراءات المتصفح وRealtime.

## إعادة التحقق وتغيير البريد وكلمة المرور (المهمة 3.6، DEC79 وDEC80)

`20261122090000_credentials.sql`، وتفاصيله في `plan/task-3.6.md`:

| الكائن | العمل |
| --- | --- |
| `app.email_change_confirmation` | داخلي، RLS مفعّلة وبلا منح: أي رابطي تغيير البريد المعلّق أُكّد عبر خادمنا، لوقت الطلب نفسه (`email_change_sent_at`). طلب جديد يصفّره |
| `app.guard_email_change()` | مُشغّل `BEFORE UPDATE OF email` على `auth.users` بشرط `when (old.email is distinct from new.email)` (شرط المالك الأول). أي تغيير لعمود البريد يُرفض `LINK_INVALID_OR_EXPIRED` ما لم يكن إكمال الطلب المعلّق بعد تأكيد الرابطين. عند الإكمال يحذف الصف ويكتب `account.email_changed` في نفس المعاملة |
| `app.confirm_email_change_link(token_hash)` | لـ `souq_web` (API021، بلا هوية): يسجّل رابطاً واحداً خلال ساعة (DEC37) بقفل الصف. المستعمل والآخر لم يُؤكَّد `LINK_INVALID_OR_EXPIRED`. يرجع `recorded` أو `complete` ورمز الرابط الآخر |
| `app.record_credential_change(action)` | لـ `souq_web`: تدقيق `account.password_changed` (API022) أو `account.email_change_requested` (API020) من جلسة عادية حية |
| `app.me()` | أُعيد إنشاؤها بعمود `pending_email`: العنوان المعلّق ما دام رابطاه صالحين، وإلا `null` |

- **المُشغّل يعتمد على أعمدة يديرها Supabase:** يُعاد فحصه مع الكود والاختبارات عند كل ترقية، بالخطوات في `ops/runbooks/supabase-upgrade.md` (شرط المالك الثاني).
- **DEC80: لا تغيير للبريد إلا بالرابطين، حتى من الإدارة.** تغيير البريد إدارياً خارج المرحلة الأولى، وإن احتيج يُبنى إجراء خاص بسبب مسجّل وتدقيق وقرار جديد من المالك.

## حذف الحساب واسترجاعه (المهمة 3.7، DEC39 وDEC41 وDEC81)

`20261122130000_account_deletion.sql`، وتفاصيله في `plan/task-3.7.md`. لا جدول جديد: الطلب هو `account_control.deletion_requested_at`، ومُشغّله يضبط `profile.hidden_from_public`.

| الدالة | العمل |
| --- | --- |
| `app.deletion_deadline(requested_at)` | داخلية: نهاية مهلة الثلاثين يوماً (FR72)، تعريف واحد لكل الدوال |
| `app.cancel_pending_for_account(user_id, reason)` | داخلية (DEC39): تلغي المعلّق للحساب بالسبب `account_restricted`، وترجع العدد. فارغة الآن |
| `app.request_account_deletion()` | لـ `souq_web` (API026، مستوى `account_reauth`): فحوص `app.assert_active_member()` بترتيبها بلا شرط الشروط (DEC81)، بقفل `FOR UPDATE`. ثم الطلب والإلغاء والتدقيق `account.deletion_requested` والإشعار. ترجع وقت الطلب |
| `app.deletion_recovery_pending(email)` | لـ `souq_web` (API027): هل يُرسل رابط استرجاع لهذا البريد. الجواب لا يغادر الخادم |
| `app.recover_account_deletion()` | لـ `souq_web` (API028): بالجلسة المحدودة من رابط الاسترجاع فقط (DEC73)، والجلسة العادية `FORBIDDEN`. حساب ليس بانتظار الحذف `LINK_INVALID_OR_EXPIRED`، وبعد المهلة `DEADLINE_PASSED`. التدقيق `account.deletion_recovered` والإشعار |

- **قاعدة DEC39 للمهام القادمة:** 5.5 (العروض) و6.1 (الصفقات) (5.6 أُلغيت بـ DEC96) تستبدل `app.cancel_pending_for_account` بـ `create or replace`، بدءاً من آخر نسخة لها، وتضيف إلغاء جدولها بالسبب `account_restricted`. تقفل صفوفها بعد قفل `account_control` الذي أخذه المستدعي، بترتيب الفصل 07. و7.4 تستدعيها للإيقاف والحظر النهائي.
- **رابط الاسترجاع** رابط دخول من Supabase (`magic_link`)، وهو ورابط استعادة كلمة المرور في خانة واحدة (`recovery_token`). يُعاد فحص ذلك عند كل ترقية لـ Supabase (`ops/runbooks/supabase-upgrade.md`).

## الإشعارات وبريدها (المهمة 3.8)

`20261122170000_notifications.sql`، وتفاصيله في `plan/task-3.8.md`:

| الكائن | العمل |
| --- | --- |
| `app.notification_event` | داخلي، RLS مفعّلة وبلا منح: قناة بريد كل حدث، `required` أو إحدى المجموعات الخمس أو `none`. ومفتاح أجنبي من `public.notification.event_type` إليه (`not valid` للصفوف التجريبية القديمة) |
| `app.notify(...)` | استُبدلت: الصف الجديد لحدث له بريد يضع مهمة `email.send` واحدة بمفتاح `email.send:<معرّف الإشعار>` في نفس المعاملة. الحدث المكرر لا صف ولا مهمة |
| `app.notification_email(id)` | لـ `souq_worker`: صف واحد إن جاز الإرسال الآن، وإلا لا شيء. العنوان من `auth.users` وقت الإرسال. `required` يُرسل أياً كانت حالة الحساب، والاختياري لحساب نشط ومجموعته مفعّلة |
| `app.member_read_actor()` | داخلية: وصول `member` لدالة قراءة، بترتيب `app.assert_active_member()` وبلا قفل |
| `app.my_notifications(before_created, before_id, limit)` | لـ `souq_web` (API078): إشعارات العضو خلال 90 يوماً، الأحدث أولاً، حتى 51 صفاً |
| `app.unread_notification_count()` | لـ `souq_web` (API115): عدد غير المقروء خلال 90 يوماً |
| `app.mark_notifications_read(ids)` | لـ `souq_web` (API079): يعلّم ما للعضو فقط، ويتجاهل الباقي بلا كشف |
| `app.update_notification_preferences(expected_version, groups)` | لـ `souq_web` (API029): المجموعات الأربع فقط (لا «اللقاءات» منذ DEC96)، وأي مفتاح آخر `BAD_REQUEST`. النسخة القديمة `STATE_CONFLICT`، وطلب بلا تغيير يُبقي النسخة |

- **حدث جديد في مهمة قادمة:** صف في `app.notification_event` في هجرتها، والصف نفسه في `packages/domain/src/notifications.ts` (اختبار التكامل يطابقهما)، ونصه داخل الموقع في `packages/i18n/src/ar/notifications.json`، ووجهته في `apps/web/lib/notifications/events.ts`. حدث `required` يحتاج بريده في `packages/email/src/notifications.ts`، والاختياري يستعمل بريد مجموعته.
- **لا نص حر في البريد (BR38):** دوال العرض لا تأخذ نص عضو أصلاً. البريد الاختياري يقول إن شيئاً تغيّر، ويفتح `/notifications`.
- **اختبار يرسل إشعاراً بحدث تجريبي** يضيف صفاً `test.<...>` للجدول ثم يحذفه مع إشعاراته ومهامه (`tests/integration/_harness/notifications.ts`).

## الصور (المهمة 4.1، DEC83)

`20261123090000_media.sql`، وتفاصيله في `plan/task-4.1.md`:

| الكائن | العمل |
| --- | --- |
| الدلاء الثلاثة | `quarantine` (خاص، 5 MiB، والأنواع الثلاثة بالترويسة)، و`media-private` (الأصل المعالج والمقاسات لكل الأغراض)، و`media-public` (عام، فارغ حتى 4.2 و4.7). لا سياسة على `storage.objects`، فالوصول بالروابط الموقّعة من الخادم فقط |
| `public.media_asset` و`public.media_derivative` | RLS مفعّلة وبلا منح. القيم المعلنة على الصورة، والحقيقية على المقاسات. مفاتيح الملفات الخاصة ثابتة: `<media_id>/<variant>.webp` |
| `app.authorize_upload(...)` | لـ `souq_web` (API037): يعيد فحص القيم، ثم حصتا RL09 (60 في الساعة و200 MiB في اليوم من الحجم المعلن)، ثم صف `pending` بمسار عشوائي ومهلة خمس دقائق. الغرض `chat` مرفوض حتى 5.3، و`student_card` مرفوض (`not_allowed`، DEC116) |
| `app.complete_upload(id, checksum, expected_size)` | لـ `souq_web` (API038): الملف في الحجر بالحجم المعلن وأُنشئ قبل المهلة، ثم `uploaded` ومهمة `image.process`. بعد المهلة `DEADLINE_PASSED` (DEC83) |
| `app.upload_status(id)` | لـ `souq_web` (API039): صورة العضو نفسه فقط، ومفتاح معاينة `w600` بعد الجاهزية |
| `app.delete_upload(id)` | لـ `souq_web` (API040): غير المرتبطة فقط. المرتبطة (`expires_at` فارغ) `STATE_CONFLICT` |
| `app.media_begin_processing` و`app.media_processed` و`app.media_rejected` | لـ `souq_worker` (`image.process`): كلها تفحص الحالة قبل الانتقال، فالتكرار لا يغيّر شيئاً (DEC71). مجموعة المقاسات الأربعة تُفحص |
| `app.media_cleanup_claim(limit)` و`app.media_cleanup_done(raw, purged)` | لـ `souq_worker` (`media.cleanup`، كل ساعة، RET01): حذف المعلّق المنتهي وغير المرتبط بعد 24 ساعة، ثم الملفات الخام بعد ساعتين من الإذن (مدة رمز الرفع، DEC83)، وملفات الصور المحذوفة |
| `app.rate_limit_take_amount(...)` | داخلية: حصة بكمية، مثل `app.rate_limit_take` لعملية واحدة |

- **ربط الصورة في المهام القادمة** (4.2 و4.7 و5.3): دالة الربط تتحقق من المالك والغرض والسياق وأن الحالة `ready`، ثم تجعل `expires_at` فارغاً. والفك يضع `detached_at` و`expires_at` بعد 24 ساعة. والنسخ إلى `media-public` بعد التزام النشر فقط، بصف `visibility = 'public'`، وإزالته عند الإخفاء والأرشفة.
- **الحدود في مكانين:** الهجرة و`packages/domain/src/media.ts`، واختبار التكامل يطابقهما.

## الإعلانات (المهمة 4.2)

`20261124090000_listings.sql`، وتفاصيله في `plan/task-4.2.md`:

| الكائن | العمل |
| --- | --- |
| `pg_trgm` | في schema `extensions`. مع `search_path = ''` تُكتب دواله ومشغّلاته بمخططها (`extensions.gin_trgm_ops`، و`operator(extensions.%)`)، و`ILIKE` يستعمل الفهرس بلا ذلك |
| `public.listing` | RLS مفعّلة وبلا منح ولا سياسات. النص محفوظ بعد NFC والقص (قيد مثل `display_name`)، والعنوان سطر واحد، والوصف يحفظ LF وTAB. `search_text` عمود محسوب من `app.search_normalize(title \|\| ' ' \|\| description)` (DEC67) بفهرس GIN. قيد `listing_free_not_negotiable` (BR08) |
| `public.listing_image` | الموضع من 1 إلى 10 (الأول الرئيسية)، والصورة في إعلان واحد (`listing_image_media_once`). ولا حدّ أدنى للصور: من 0 إلى 10 (DEC97؛ حُذف المُشغّل المؤجل `listing_images_required` في `m1_rules`) |
| `app.active_categories()` | لـ `souq_web` (API030): الصفوف النشطة بترتيب العرض (و`app.active_meeting_points()` حُذفت بـ DEC96) |
| `app.publish_listing(key, input)` | لـ `souq_web` (API034). بالترتيب: `assert_active_member`، والبنية (`BAD_REQUEST`)، و`idempotency_claim`، وRL05 (`RL05:hour` و`RL05:day`، مشتركان مع طلبات الشراء في 4.6)، وقفل صف `profile` للبائع ثم حد 200 (`LIMIT_REACHED`)، والحقول، والصور مقفلة بترتيب المعرّف (`MEDIA_INVALID` و`MEDIA_NOT_READY` بالحقل `media_ids.<n>`)، ثم الإدراج و`expires_at` فارغ للصور ومهمة `media.publish`. ترجع `(listing_id, created)` |
| `app.owner_listing(id)` و`app.owner_listing_images(id)` | لـ `souq_web`: إعلان العضو نفسه وصوره، و`public_ready` حين توجد المقاسات العامة الثلاثة |
| `app.media_publish_files(listing)` و`app.media_published(listing)` | لـ `souq_worker` (`media.publish`، SEC08): المقاسات الخاصة لإعلان نشط غير مخفي، ثم تسجيل صفوف `public` بعد النسخ تحت قفل الإعلان، أو مفاتيح النسخ التي تُحذف إن لم يعد مؤهلاً. الأصل لا يُنسخ أبداً |

- **مفاتيح الملفات العامة** هي مفاتيح الخاصة نفسها (`<media_id>/<variant>.webp`) في `media-public`. العنوان يُبنى فقط حين `public_ready` (ملاحظة المالك 2 على 4.2: «الصور قيد التجهيز» في 4.3).
- **إزالة النسخ العامة** عند الأرشفة وحذف الصور في 4.4 (قسم «إدارة الإعلانات»)، وعند الإخفاء في 7.5، بنفس المفاتيح الثابتة.
- **اختبار يطابق الحدود** بين الهجرة و`packages/domain/src/listing.ts` في `listings-publish.test.ts`.

## السوق (المهمة 4.3، DEC84)

`20261125090000_market.sql`، وتفاصيله في `plan/task-4.3.md`:

| الكائن | العمل |
| --- | --- |
| فهارس السوق | جزئية على `status = 'active' and moderation_hidden_at is null`: `listing_market_newest` (`created_at desc, id desc`)، و`listing_market_price` (`price_minor, id`، للاتجاهين)، و`listing_market_category_newest`، و`listing_search_compact_trgm` (GIN على `replace(search_text, ' ', '')`) |
| `app.market_listings(q, category, condition, sort, after_tier, after_value, after_id, limit)` | لـ `souq_web` (API031، والرئيسية، و`/market`). النشط فقط (المباع لا يظهر، DEC84)، بلا المخفي، وصاحبه غير مخفي ولا محذوف. `match_tier` 1 «مطابقة» (كل كلمة جزء من `search_text`، أو العبارة بلا مسافات جزء منه بلا مسافات) و2 «قريبة» (`<%` بحد 0.5 مضبوط على الدالة). الترتيب: المجموعة، ثم `sort`، ثم المعرّف. `force_custom_plan` حتى يرى المخطط المعاملات فتسقط فروع الفلتر الغائب. أخطاء الحقول `q` و`sort` و`limit`، و`INVALID_CURSOR` |
| `app.public_listing(id)` و`app.public_listing_images(id)` | لـ `souq_web` (API032). النشط أو المباع، بلا المخفي والمؤرشف وإعلان الحساب المقيّد: وإلا لا صف (404 عامة). القدرات من هوية المعاملة بأول سبب: `sign_in_required` ثم `own_content` ثم `account_restricted` ثم `context_closed`، ثم للعرض `free_item` و`not_negotiable`. عمود الشارة `false` دائماً ولا يقرؤه الخادم (DEC116)، والتقييمات صفر حتى 6.2 |
| `app.public_viewer()` و`app.public_listing_visible(id)` | داخليتان بلا منح: قارئ الصفحة العامة (الجلسة المنتهية أو المحدودة زائر، بلا خطأ)، وما يظهر للعامة من إعلان |

- **`listing_search_compact_trgm`** ثلاثياته كثيفة (نص بلا مسافات)، فعلى سوق صغير يفضّل المخطط المسح أو فهرساً آخر. `search-quality.test.ts` يثبت أنه يخدم الشرط، لا أنه المختار دائماً.
- **5.5 و5.7** تضيفان سببي العرض المعلّق والحظر إلى `app.public_listing` بنسخة جديدة منها، من آخر نسخة.
- **RL04** يُعدّ في الخادم على اتصال منفصل قبل القراءة (`lib/listings/limits.ts`)، لأن دالة القراءة STABLE لا تكتب.
- **مجموعة R11** في `tests/integration/search-quality.test.ts`: أي تغيير في قواعد DEC67 أو DEC84 أو الحد يغيّر جدولها، ويحتاج قراراً جديداً.

## إدارة الإعلانات (المهمة 4.4، DEC85)

`20261127090000_owner_listings.sql`، وتفاصيله في `plan/task-4.4.md`:

| الكائن | العمل |
| --- | --- |
| `listing_lifecycle_columns` | قيد CHECK: النشط بلا أعمدة بيع وأرشفة، والمباع له `sold_at`، والمؤرشف له `previous_status` (نشط أو مباع، و`sold_at` موجود إن كان مباعاً) و`archive_reason` و`archived_at`. كل دالة لاحقة (6.1 و7.5 و8.1) تكتب الحالة كاملة. أكملت الهجرة صفوف الاختبارات القديمة قبله |
| `app.listing_restorable_until(...)` | داخلية: `archived_at + 90 days` لأرشفة المالك من حالة نشطة، وإلا null (BR27) |
| `app.owner_listing(id)` | أُعيد إنشاؤها بعمود `restorable_until` |
| `app.my_listings(status, after_key, after_id, limit)` | لـ `souq_web` (API033): تبويب واحد لإعلانات العضو، فيه المخفي إدارياً في «النشط». الترتيب بوقت التبويب (`created_at` أو `sold_at` أو `archived_at`) ثم المعرّف، والمؤشر `(sort_key, id)`. الصور مصفوفتان بترتيبها |
| `app.update_listing(id, expected_version, patch)` | لـ `souq_web` (API035): `assert_active_member`، والبنية، وقفل الإعلان (`NOT_FOUND` لغير صاحبه، و`FORBIDDEN` للمخفي، و`STATE_CONFLICT` لغير النشط وللنسخة)، والحقول بعد الدمج (الفئة والنقطة المعطّلتان تبقيان ما لم تتغيرا)، والصور (قائمة كاملة، والجديدة بقواعد النشر)، و«لا تغيير» بلا عدّ، ثم حد DEC85 (`DEC85:hour`، 30) والحفظ. الصورة المفصولة `expires_at` بعد 24 ساعة (RET01)، ومهمة `media.publish` حين تتغير الصور |
| `app.transition_listing(id, action, expected_version)` | لـ `souq_web` (API036): `mark_sold` (نشط إلى مباع)، و`archive` (نشط أو مباع، ويحفظ `previous_status`)، و`restore` (أرشفة المالك من نشط، قبل 90 يوماً وإلا `DEADLINE_PASSED`، وسقف 200 تحت قفل صف `profile` وإلا `LIMIT_REACHED`). كل إجراء على المخفي `FORBIDDEN`. الأرشفة والاسترجاع تُنشئان مهمة `media.publish` |
| `app.media_unpublish_files(listing, detached)` و`app.media_unpublished(removed)` | لـ `souq_worker`: مفاتيح النسخ العامة لصور لم تعد مؤهلة (صور إعلان غير نشط وغير مباع أو مخفي، والصور المفصولة غير المرتبطة بإعلان مؤهل)، ثم تحت أقفال الصور تُكتب `deleted_at` لصفوفها العامة، وترجع مفاتيح ما صار مؤهلاً في الأثناء ليُنسخ ثانية |
| `app.media_published(listing)` | تعيد الصف العام المزال نفسه عند الاسترجاع (القيد الفريد `(media_id, variant, visibility)`) |
| `app.media_public_eligible(media)` | داخلية: صورة إعلان نشط أو مباع غير مخفي |

- **مفتاح منع التكرار** لمهمة `media.publish` بعد النشر فيه نسخة الإعلان: `media.publish:<listing_id>:<version>`. فهرس `job_dedupe` دائم، فالمفتاح بلا نسخة لا يُنشئ مهمة ثانية أبداً. والنشر (4.2) يبقى `media.publish:<listing_id>`.
- **المزامنة بأي ترتيب (DEC71):** كل خطوة تقرر من الحالة لحظتها، فمهمة قديمة لا تزيل نسخ إعلان استُرجع، ولا تسجّل نسخ إعلان أُرشف.
- **BR41:** المهمة 5.5 تضيف إلغاء العروض المعلّقة إلى `app.update_listing` (`price_changed` و`made_free_or_fixed`) و`app.transition_listing` (`context_closed` للبيع والأرشفة)، بنسخة جديدة من آخر نسخة.
- **7.5** تضيف مهمة `media.publish` عند الإخفاء ورفعه، و`app.media_public_eligible` يستبعد المخفي من الآن.
- **اختبار يطابق الحدود** بين الهجرة و`packages/domain/src/listing-lifecycle.ts` في `listings-manage.test.ts`.

## المفضلة (المهمة 4.5، DEC86)

`20261128090000_favorites.sql`، وتفاصيله في `plan/task-4.5.md`:

| الكائن | العمل |
| --- | --- |
| `public.favorite` | `(user_id, listing_id)` مفتاح أساسي (TC06: قيد في القاعدة، لا فحص ثم إدراج)، و`created_at` وقت الحفظ. RLS مفعّل بلا سياسة ولا صلاحية: المتصفح لا يقرؤه. الفهرسان `(user_id, created_at desc, listing_id desc)` للقائمة و`(listing_id)` |
| `app.save_favorite(listing)` | لـ `souq_web` (API049): `assert_active_member`، ثم `NOT_FOUND` لإعلان لا يراه العامة (`app.public_listing_visible`)، وقفل صف `profile`، والحفظ المكرر لا يغيّر شيئاً ولا يُعدّ، ثم سقف 500 (`LIMIT_REACHED`، يُعدّ «غير المتاح» أيضاً)، والإدراج، ثم حد النجاح `DEC86:hour` (120). المباع يُحفظ، وإعلان العضو نفسه `SELF_ACTION` (DEC102، `m1_rules`) |
| `app.remove_favorite(listing)` | لـ `souq_web` (API050): `assert_active_member` ثم الحذف. تنجح دائماً، بلا حد |
| `app.my_favorites(after_key, after_id, limit)` | لـ `souq_web` (API048): مفضلة العضو بالأحدث حفظاً ثم المعرّف، والمؤشر `(saved_key, listing_id)`. `available` هو `public_listing_visible`، وإن كان خطأً فكل أعمدة البطاقة null (UC05) |
| `app.favorite_flags(listing_ids)` | لـ `souq_web`: ما حفظه القارئ من القائمة (51 على الأكثر)، لـ `is_favorite` في API031 وAPI032. القارئ من `app.public_viewer()`، فالزائر والجلسة المحدودة بلا صفوف ولا خطأ |

- **دالتا السوق لم تتغيرا:** `is_favorite` من `app.favorite_flags` في نفس المعاملة، فلا تتغير خطط `EXPLAIN` في `search-quality.test.ts`.
- **الحذف النهائي (8.1):** صف `profile` يبقى مستعاراً بعد حذف الحساب، فـ `on delete cascade` لا يحذف المفضلة وحده. `app.purge_account` يحذف مفضلة الحساب المحذوف صراحة (RET06). وحذف الإعلان النهائي (RET03) يحذف صفوفه بالـ cascade.
- **لا إشعار للبائع ولا تدقيق:** العلاقة خاصة (FR15).
- **اختبار يطابق الحدود** بين الهجرة و`packages/domain/src/favorites.ts` في `favorites.test.ts`.

## طلبات الشراء (المهمة 4.6، DEC87)

`20261128120000_wanted_requests.sql`، وتفاصيله في `plan/task-4.6.md`:

| الكائن | العمل |
| --- | --- |
| `public.wanted_request` | الطلب ودورة حياته. CHECK للنصوص (5 إلى 100 و10 إلى 1000 محرفاً بعد NFC والقص)، والميزانية null أو 0 إلى 5,000,000، و`reopen_count` 0 أو 1، و`expires_at` لا يتجاوز الإنشاء + 60 يوماً (BR37، DEC101). قيد `wanted_lifecycle_columns`: كل حالة بأعمدتها كاملة، والمعاد فتحه يحفظ أول إغلاقه. `search_text` مولَّد كالإعلان (DEC67). RLS مفعّل بلا سياسة ولا صلاحية |
| `app.create_wanted(key, input)` | لـ `souq_web` (API045)، بترتيب `app.publish_listing`: البنية، ثم `idempotency_claim` (`POST /api/wanted`)، ثم RL05 **بنفس عدادي الإعلانات ومفتاحهما**، ثم قفل `profile` وسقف 20 نشطاً الآن، ثم الحقول (`unavailable` للفئة أو المكان المعطّل). الانتهاء بعد 30 يوماً (DEC101) |
| `app.update_wanted(id, version, patch)` | لـ `souq_web` (API046): تعديل جزئي. `NOT_FOUND` لطلب غيره، و`FORBIDDEN` للمخفي، و`STATE_CONFLICT` لغير النشط الآن أو نسخة قديمة. ما لم يتغير يرجع نفس النسخة ولا يُعدّ، ثم `DEC87:hour` (30). مكان BR41/DEC46 تعليق للمهمة 5.5 |
| `app.transition_wanted(id, action, version)` | لـ `souq_web` (API047): `found` و`close` من النشط، و`reopen` من الموجود أو المغلق مرة واحدة قبل `app.wanted_reopen_deadline()` (`DEADLINE_PASSED` بعدها)، وسقف 20 تحت قفل `profile` (`LIMIT_REACHED`). غير ذلك `STATE_CONFLICT` |
| `app.wanted_list(...)` | لـ `souq_web` (API042): النشط الآن وغير المخفي لصاحب ظاهر، بمطابقة DEC84 والترتيب: المجموعة، ثم الأحدث، ثم المعرّف |
| `app.public_wanted(id)` | لـ `souq_web` (API043): أي حالة، بحالته الآن، وصاحبه وصلاحيات القارئ، أو لا صف |
| `app.my_wanted(status, after_key, after_id, limit)` و`app.owner_wanted(id)` | لـ `souq_web` (API044 ورد API045 إلى API047): طلبات العضو بالحالة الآن، و`reopen_available_until` |
| `app.expire_wanted_requests(limit)` | لـ `souq_worker` (`wanted.expire`، كل 15 دقيقة): يغلق ما حان انتهاؤه بالسبب `expired` ووقت إغلاق هو `expires_at`، بـ `skip locked`، وإشعار `wanted.expired` داخل الموقع فقط بمفتاح لكل طلب ونهاية |

- **الحالة الآن (DEC87):** الطلب النشط بعد `expires_at` مغلق، منتهٍ، في كل قراءة وكتابة، ولو لم تمر مهمة العامل. `app.wanted_status_at()` هو هذا الشرط، والمقارنة `expires_at <= now` في كل مكان. الكتابات تقارن `expected_version` بالنسخة المخزنة، فمرور العامل بين القراءة والإجراء يعطي `STATE_CONFLICT`.
- **أدوات الاختبار:** `fixtureWanted` (`tests/integration/_harness/wanted.ts`) يكتب الطلب بأعمدة حالته كاملة، ويرجع `created_at` إلى الماضي بدل تحريك الساعة (`app.app_now()` هو `now()`). و`insertWanted` في `tests/e2e/market-helpers.ts`.
- **الحذف النهائي (8.1):** إغلاق الطلبات النشطة بالسبب `account_deletion` (DEC61)، ومحو محتوى المغلق بعد 365 يوماً (RET03).
- **اختبار يطابق الحدود** بين الهجرة و`packages/domain/src/wanted.ts` في `wanted.test.ts`.

## الملف العام والصورة الشخصية (المهمة 4.7، DEC88)

`20261128150000_public_profile.sql`، وتفاصيله في `plan/task-4.7.md`:

| الكائن | العمل |
| --- | --- |
| `profile.avatar_id` | الصورة الحالية (بغرض `avatar`)، بلا تتالٍ، وخارج صلاحيات أعمدة المتصفح (DEC77) |
| `app.update_profile(version, patch)` | نسخة جديدة لـ API016 بقاعدة TC75: صورة العضو بغرض `avatar`، `ready`، وغير مربوطة أو الحالية، وإلا `MEDIA_INVALID` (أو `MEDIA_NOT_READY`) في الحقل `avatar_id`. الجديدة تُربط (`expires_at` فارغ)، والقديمة تُفك (`detached_at`، و`expires_at` بعد 24 ساعة، RET01)، وتُضاف مهمة `avatar.publish` بالمفتاح `avatar.publish:<profile>:<version>` مع الصورة المفكوكة. تغيير الصورة يُعدّ في DEC78 |
| `app.me()` | تضيف `avatar_media_id` (الصورة التي لها نسخ عامة) و`avatar_pending` (صورة بلا نسخ بعد) |
| `app.public_avatar(profile)` | داخلية: صورة ملف ظاهر لها النسخ العامة الثلاث، أو null (الحرف الأول) |
| `app.avatar_unpublish_files` و`app.avatar_unpublished` و`app.avatar_publish_files` و`app.avatar_published` | لـ `souq_worker` (`avatar.publish`)، بنفس خطوات `media.publish`: إزالة نسخ ما لم يعد مؤهلاً، ثم نسخ w150 وw600 وw1200 للصورة الحالية إن كان الملف ظاهراً، وتسجيلها تحت قفل `profile` |
| المُشغّل `profile_avatar_visibility` | عند تغيّر `hidden_from_public` أو `deleted_at` لملف له صورة: مهمة `avatar.publish` بمفتاح فيه رقم المعاملة. فالإيقاف والحظر وطلب الحذف يزيلون النسخ العامة، ورفعها يعيدها |
| `app.media_public_leftovers(limit)` و`app.media_public_removed(ids)` | لـ `souq_worker` (`media.cleanup`): شبكة أمان تحذف النسخ العامة لأي صورة محذوفة بقيت لها نسخ |
| `app.public_profile(id)` | لـ `souq_web` (API017): الحقول العامة وأعداد التبويبات، أو لا صف لصاحب مخفي أو محذوف (404 عام، DEC88). الكلية باسمها ولو عُطّلت |
| `app.profile_listings(profile, status, after_value, after_id, limit)` | لـ `souq_web` (API018): بطاقات `active` بالأحدث نشراً و`sold` بالأحدث بيعاً، ثم المعرّف، بفهرسين جزئيين على `seller_id` |
| `app.profile_wanted(profile)` | لـ `souq_web`: الطلبات النشطة الآن، 20 على الأكثر (DEC88) |
| `app.public_listing(id)` و`app.public_wanted(id)` | نسخ جديدة تضيف صورة البائع أو صاحب الطلب (`seller_avatar_media_id` و`requester_avatar_media_id`) |

- **الأداة للاختبار:** `readyAvatar` و`patchProfile` و`runAvatarPublish` في `tests/integration/_harness/profile.ts`.
- **للمهمة 7.5:** إزالة المشرف للصورة (API118، `remove_avatar`) تفكها كما يفعل API016 وتضيف `avatar.publish`. **وللمهمة 8.1:** الحذف النهائي يزيل الصورة (RET06)، والمُشغّل يضيف المزامنة عند `deleted_at`.

## المحادثات (المهمة 5.1، DEC89)

`20261129090000_conversations.sql`، وتفاصيله في `plan/task-5.1.md`:

| الكائن | العمل |
| --- | --- |
| `public.conversation` | محادثة على إعلان أو طلب بالضبط (`conversation_one_context`)، بطرفين مختلفين (`conversation_two_parties`)، وواحدة لكل سياق وزوج (`conversation_listing_pair` و`conversation_wanted_pair`، DEC10). `context_snapshot` العنوان والسعر أو الميزانية ومعرّف الصورة المصغرة لحظة الإنشاء (DEC11). السياق والطرفان واللقطة لا تتغير (المُشغّل `conversation_fixed_columns`، FR28). بلا تتالٍ (RET06) |
| `public.conversation_member` | صف لكل طرف بمؤشر القراءة `last_read_seq`. مُشغّل مؤجل يفرض صفّين بالضبط: المشتري والبائع (BR29) |
| `rls.is_conversation_participant(id)` | قاعدة الطرف الوحيدة: القراءات الآن، وسياسات Realtime في 5.4 |
| `app.lock_pair(a, b)` | داخلية: قفل معاملة على الزوج المرتّب (الفصل 07). الحظر في 5.7 يأخذ نفس المفتاح |
| `app.start_conversation(listing, wanted)` | لـ `souq_web` (API051): المحادثة الموجودة أولاً بلا عدّ، ثم السياق الظاهر (وإلا `NOT_FOUND`) وغير العضو نفسه (`SELF_ACTION`)، ثم الأقفال بالترتيب (صفوف `account_control` بالمعرّف، ثم الزوج، ثم السياق)، ثم إعادة الفحص (`CONTEXT_CLOSED`، والطرف المخفي `NOT_FOUND`)، ثم الإدراج وRL06 للجديدة فقط (`RL06:hour` 20، و`RL06:day` 50) |
| `app.my_conversations(q, after_key, after_id, limit)` | لـ `souq_web` (API052): الأحدث نشاطاً ثم المعرّف. المحادثة بلا رسالة لمن بدأها فقط (DEC89). `q` في عنوان اللقطة واسم الطرف الآخر |
| `app.my_conversation_counts()` | لـ `souq_web`: عدد محادثات الصندوق، وعدد الرسائل الواردة غير المقروءة منفصلاً (صفر حتى 5.2) |
| `app.conversation_detail(id)` | لـ `souq_web` (API053): للطرفين في كل الأحوال، ولا صف لغيرهما |

**الخصوصية (تحكم المجموعة 5 كلها):**

- **يقرأ المحادثة طرفاها فقط.** كل قراءة تمر بـ `rls.is_conversation_participant`، والطرف الثالث والزائر يحصلان على نفس رد المعرّف غير الموجود.
- **لا قراءة للمحادثات لأي دور إداري.** الطريق الوحيد لقطة أدلة البلاغ في 7.2 (DEC43، DEC60، SEC02، TC57). ومن يملك `postgres` على الخادم يقرأ الجداول تقنياً، وهذا يُضبط بإجراء تشغيل في 8.x.
- **لا شيء من المحادثة في البريد ولا السجلات ولا التدقيق:** بدء المحادثة بلا إشعار ولا تدقيق. والسجل قالب المسار ورمز الخطأ ومعرّف التتبع فقط (NFR13، BR38).
- **الطرف المخفي (DEC89):** يبقى اسمه، بلا كلية ولا صورة ولا رابط، والإجراءات معطّلة بالسبب `party_unavailable`.
- **للمهمة 5.2:** الرسالة الأولى ترفع `last_seq`، فتظهر المحادثة في صندوق الطرف الآخر. و`unread_count` و`unread_incoming_total` يُحسبان من الرسائل الواردة بعد `last_read_seq`. **وللمهمة 5.4:** صلاحيات أعمدة مسماة وسياسات بالمساعد نفسه. **وللمهمة 5.7:** فحص الحظر مكانه معلَّم في `app.start_conversation` تحت قفل الزوج.

## الرسائل ومؤشر القراءة (المهمة 5.2، DEC90)

`20261130090000_messages.sql`، وتفاصيله في `plan/task-5.2.md`:

| الكائن | العمل |
| --- | --- |
| `public.message` | رسالة أو بطاقة (5.5 و5.6). الترتيب `message_seq` لكل محادثة (`message_conversation_seq`، DEC13)، ورسالة منطقية واحدة لكل مرسل و`client_message_id` (`message_client_message`، DEC14). النص مخزّن مطبّعاً (NFC وحذف المسافات، وCR LF يصير LF) و1-2000 محرف بلا محارف تحكم (`message_body_rules`). `sender_id` فارغ لرسائل النظام فقط، وكل رسالة عضو لها `client_message_id`. لا تتغير بعد الحفظ (المُشغّل `message_immutable`). RLS بلا صلاحية ولا سياسة حتى 5.4 |
| `app.send_message(conversation, client_message_id, body)` | لـ `souq_web` (API055): العضو النشط، ثم النص (`VALIDATION_FAILED` على `body`)، ثم الطرف (وإلا `NOT_FOUND`). الإعادة بنفس المعرّف ترجع الرسالة بلا عدّ، وبنص مختلف `IDEMPOTENCY_CONFLICT`. ثم الأقفال (صفوف `account_control` بالمعرّف، ثم الزوج، ثم المحادثة `FOR UPDATE`)، والطرف الآخر المخفي `FORBIDDEN`، ومكان فحص الحظر لـ 5.7، وRL07 (`RL07:member_minute` 30، و`RL07:member_day` 2000، و`RL07:conversation_minute` 10)، ثم `last_seq + 1` والرسالة وإشعار `message.new` |
| `app.mark_conversation_read(conversation, through_seq, mark_all)` | لـ `souq_web` (API056): الأكبر بين المؤشر و`through_seq` (أو `last_seq`)، و`through_seq` بعد `last_seq` `VALIDATION_FAILED`. وبلوغ `last_seq` يجعل إشعارات `message.new` للمحادثة مقروءة |
| `app.conversation_messages(conversation, after_seq, before_seq, limit)` | لـ `souq_web` (API054): للطرفين فقط، ولا صف لغيرهما. مع `after_seq` التالية تصاعدياً، وإلا السابقة أو الأحدث تنازلياً (الخادم يعرضها تصاعدياً). `client_message_id` لرسائل القارئ فقط |
| `app.conversation_rows` و`app.my_conversations` و`app.my_conversation_counts` | نسخ جديدة: `unread_count` و`unread_incoming_total` من الرسائل بعد `last_read_seq` بلا رسائل القارئ ولا النظام (BR31)، و`last_message_preview` (أول 80 محرفاً في سطر واحد) و`last_message_mine` (DEC90) |
| `message.new` | حدث داخل الموقع فقط (القناة `none`، SEC11). واحد لكل محادثة حتى تُقرأ: المفتاح `message.new:<محادثة>:<مؤشر المستلم>` |

- **الخصوصية:** نص الرسالة لا يصل إلى البريد ولا الإشعار (نصه ثابت) ولا السجلات ولا التدقيق. لا `app.audit` للرسائل، ولا خطأ يحمل النص.
- **الصور في 5.3** (القسم التالي). **وللمهمة 5.4:** صلاحيات أعمدة مسماة وسياسة بـ `rls.is_conversation_participant`، والبث بالرقم والتسلسل فقط. **وللمهمة 5.7:** فحص الحظر مكانه معلَّم في `app.send_message` تحت قفل الزوج.
- **أداة الاختبار:** `say` و`send` و`mark` في `tests/integration/messages.test.ts`، و`sendThroughApi` في `tests/e2e/messages.spec.ts`. كل اختبار يفرغ عدادات RL06 وRL07 قبله (حد المحادثة 10 في الدقيقة).

## صور المحادثة (المهمة 5.3، DEC91)

`20261130150000_chat_images.sql`، وتفاصيله في `plan/task-5.3.md`:

| الكائن | العمل |
| --- | --- |
| `public.message_attachment` | صور رسالة `image` بترتيبها (1 إلى 3، المفتاح `(message_id, position)`)، والصورة في رسالة واحدة فقط (`message_attachment_media_once`). المُشغّل `message_attachment_binding` يرفض صورة ليست صورة محادثة للمرسل نفسه في نفس المحادثة (TC41، TC75)، و`message_images_required` المؤجَّل يرفض رسالة `image` بلا صور عند الالتزام. لا تتغير بعد الحفظ. RLS بلا صلاحية ولا سياسة حتى 5.4 |
| `app.authorize_upload` | نسخة جديدة: الغرض `chat` يلزمه `context_id` لمحادثة يشارك فيها العضو (وإلا `context_id`/`not_found`)، والطرف الآخر المخفي `FORBIDDEN`. ومكان فحص الحظر لـ 5.7 معلَّم |
| `app.send_message(conversation, client_message_id, body, media_ids)` | نسخة بمعامل رابع: حتى 3 صور بلا تكرار، والنص معها اختياري. الصور مقفلة بترتيب المعرّف بعد المحادثة، ثم `MEDIA_INVALID` أو `MEDIA_NOT_READY` على `media_ids.<الترتيب>`، ثم الرسالة `image` وصورها و`expires_at = null` على كل صورة. الإعادة تقارن النص والصور بترتيبها |
| `app.conversation_attachments(conversation, message_ids)` | لـ `souq_web` (API054 والصفحة): صور الرسائل ومفتاح w600 الخاص (null إن حُذفت)، للطرفين فقط. الخادم يوقّع الروابط 60 ثانية بعد المعاملة |
| `app.chat_media_access(media, conversation)` | لـ `souq_web` (API041): مفتاح w1200 الخاص لصورة مرسلة في رسالة من نفس المحادثة، للطرفين فقط، ولا صف لغيرهما |
| `app.conversation_rows` و`app.my_conversations` | نسخ جديدة بعمود `last_message_image_count` (DEC91) |

- **خاصة دائماً:** لا مهمة تنسخ صورة محادثة إلى `media-public`، ولا رابط عام لها. الطرف الثالث والمشرف نفس 404. أدلة البلاغ في 7.2 (DEC43، DEC60).
- **الحفظ:** الصورة المرسلة `expires_at` فيها null، فلا يحذفها `media.cleanup`. تبقى مع المحادثة حتى RET04 (المهمة 8.1)، ولو حُذف حساب المرسل (DEC91). وغير المرسلة تُحذف بعد 24 ساعة (RET01).
- **أداة الاختبار:** `chatImage` في `tests/integration/chat-images.test.ts` (رفع حقيقي ومعالجة العامل)، و`addImages` في `tests/e2e/chat-images.spec.ts`. كل اختبار يفرغ عدادات RL06 وRL07 وRL09.

## التحديث الفوري (المهمة 5.4، DEC92)

`20261201090000_realtime.sql`، وتفاصيله في `plan/task-5.4.md` و`contracts/realtime.md`:

| الكائن | العمل |
| --- | --- |
| الدور `souq_realtime` | دور رمز Realtime (API120). NOLOGIN، ولا يملك شيئاً، ولا صلاحية له في `public` و`app` و`rls` إلا تنفيذ `app.realtime_topic_allowed`. يقرأ `realtime.messages` عبر سياستها فقط. PostgREST لا يستطيع التحول إليه. يفحصه `realtimeRoleRules` في `tests/integration/_harness/security.ts` |
| `app.realtime_topic_allowed(topic)` | شرط الانضمام: `conversation:{id}` لطرف والطرف الآخر غير مخفي، و`user:{id}` لصاحبه، وفي الحالتين شروط `app.assert_active_member()` بلا `amr` (جلسة الرمز في `auth.sessions`، ولا حذف ولا إيقاف ولا حظر، والبريد مؤكد، والشروط مقرّة). مكان فحص الحظر لـ 5.7 معلَّم. `sub` في الرمز `realtime:{id}` لا المعرّف وحده |
| السياسة `realtime_private_read` | SELECT على `realtime.messages` لـ `souq_realtime` بتلك الدالة. لا سياسة كتابة: لا بث ولا Presence من المتصفح |
| `app.realtime_notify(topic, type, fields)` | بث خاص بلا محتوى بـ `realtime.send` في نفس المعاملة، فالمعاملة الملغاة لا تبث (TC40)، وفشل البث لا يُفشل الكتابة. بلا صلاحية: تستدعيها المُشغّلات فقط |
| المُشغّلات | `message_realtime` (رسالة جديدة: `message.created` و`inbox.changed`)، و`conversation_member_read_realtime` (تقدم المؤشر: `read.changed`)، و`notification_realtime` و`notification_read_realtime` (`notifications.changed`) |
| `app.realtime_token_grant()` | لـ `souq_web` (API120): `app.assert_active_member()` ثم 120 رمزاً في الساعة لكل جلسة (`DEC92:session_hour`، حد نجاح) |

- **مهمة جديدة تبث حدثاً** (5.5، 5.6، 6.1): مُشغّل أو استدعاء لـ `app.realtime_notify` في نفس المعاملة، بأسماء حقول العقد فقط، ولا نص ولا اسم ولا مبلغ ولا رابط.
- **القنوات العامة مطفأة:** `pnpm db:realtime-private` بعد كل تشغيل (Realtime يعيد كتابة إعداده عند البدء)، و`pnpm db:start` و`db:restart` و`db:e2e` يشغّلونه.
- **أداة الاختبار:** `listen` في `tests/integration/realtime.test.ts` (اشتراك حقيقي بـ realtime، ورمز يُجدَّد من دالة `accessToken` كالمتصفح). رمزان بنفس الثانية والمطالبات متطابقان، فلا ترسل المكتبة الثاني.

## عروض السعر (المهمة 5.5، DEC93)

`20261201120000_offers.sql`، وتفاصيله في `plan/task-5.5.md`. **الموقع لا يستقبل أي دفع:** العرض المقبول اتفاق مبدئي على السعر فقط، لا يحجز شيئاً ولا يغيّر حالة الإعلان أو الطلب (FR36، BR12).

| الكائن | العمل |
| --- | --- |
| `public.offer` | بطاقة عرض لرسالة من نوع `offer` (بلا نص) في محادثتها. RLS بلا صلاحية للمتصفح (DEC77). القيود: المبلغ 100 إلى 5,000,000، والمرجع موجب، و`expires_at = created_at + 72 ساعة`، و`cancel_reason` مع `cancelled` فقط، و`responded_at` لكل حالة غير `pending`، و**فهرس فريد جزئي: عرض معلّق واحد لكل محادثة** (BR33، TC43). المُشغّل `offer_binding` يربطه برسالة المشتري في محادثته بالأدوار، و`offer_transition_guard` يسمح بتغيير واحد من `pending` إلى حالة نهائية مع `version + 1` ولا يغيّر بيانات البطاقة |
| `app.offer_status_at(status, expires_at, now)` | DEC93 أ: العرض المعلّق بعد `expires_at` منتهٍ في كل قراءة وكتابة (كـ DEC87) |
| `app.send_offer(conversation, client_message_id, amount)` | API057 لـ `souq_web`: ترتيب الفصل 07 (الحسابان FOR SHARE، ثم `app.lock_pair`، ثم السياق FOR SHARE، ثم المحادثة FOR UPDATE)، والمشتري وحده، والطرف الآخر ظاهر، والسياق نشط وظاهر (`CONTEXT_CLOSED`)، وسعر موجب قابل للتفاوض أو ميزانية موجبة (`NOT_ALLOWED_FOR_CONTEXT`)، ثم RL08 (`RL08:conversation_hour` 10 و`RL08:member_hour` 60، حد نجاح، مشترك مع 5.6). `client_message_id` مفتاح التكرار (DEC93 د). مكان فحص الحظر لـ 5.7 معلَّم |
| `app.decide_offer(offer, action, expected_version, key)` | API058 لـ `souq_web`: `Idempotency-Key`، والبائع يقبل أو يرفض والمشتري يسحب (`FORBIDDEN`)، ونفس الأقفال ثم العرض FOR UPDATE، وتحديث شرطي واحد (معلّق، والنسخة، وقبل `expires_at`) وإلا `STATE_CONFLICT`. القبول وحده يشترط سياقاً مفتوحاً وطرفاً ظاهراً. مكان فحص الحظر معلَّم |
| `app.cancel_offer_rows(ids, reason, cause)` | داخلية: تلغي المعلّق منها بالسبب (والمنتهي يُكتب منتهياً)، وتُشعر الطرف الذي لم يتسبب |
| `listing_offer_effects` و`wanted_offer_effects` | مُشغّلان بعد تحديث السعر أو التفاوض أو الميزانية أو الحالة أو الإخفاء: `price_changed` و`made_free_or_fixed` و`context_closed` (BR41، DEC46)، و`context.changed` لكل محادثات السياق. يعملان تحت قفل صف السياق، فكل طريق يغيّره (API035، API036، API046، API047، `wanted.expire`، وإخفاء 7.5) يلغي العروض في نفس المعاملة |
| `app.cancel_pending_for_account()` | DEC39: تلغي عروض الحساب المعلّقة بائعاً ومشترياً بالسبب `account_restricted`. وأضافت 6.1 الصفقات إليها |
| `app.expire_offers(limit)` | `offer.expire` لـ `souq_worker` كل 15 دقيقة: تكتب `expired` وتُشعر الطرفين داخل الموقع (`offer.expired`، بلا بريد) |
| القراءات | `app.conversation_offers()` (بطاقات API054)، و`app.offer_detail()` (رد API058)، و`app.my_offers()` (API113)، لطرفي المحادثة فقط. و`app.conversation_rows()` تضيف `has_pending_offer` (القدرة) و`last_message_offer_amount` (معاينة الصندوق، DEC93 ح) |
| الأحداث | `offer.received` و`offer.accepted` و`offer.rejected` و`offer.cancelled` (بريد مجموعة «العروض» الاختيارية)، و`offer.withdrawn` و`offer.expired` (داخل الموقع فقط). النص ثابت بلا اسم ولا مبلغ (BR38). و`offer.changed` على قناة المحادثة بحقول العقد فقط |

- **5.7 (الحظر):** `app.cancel_offer_rows(ids, 'blocked', blocker)` لعروض محادثات الزوج المعلّقة، والفحص في مواضع BR30 المعلّمة في `app.send_offer` و`app.decide_offer`.
- **أدوات الاختبار:** `pastOffer` في `tests/integration/offers.test.ts` يكتب عرضاً مضت ساعاته الـ 72 مع رسالته. وأي اختبار يغيّر سعر إعلان له عروض معلّقة يلغيها (المُشغّل).

## إلغاء اقتراح اللقاء ونقاط اللقاء (DEC96، المهمة م1)

`20261210090000_remove_meetups.sql` يلغي ما بنته المهمة 5.6 (DEC94) ونقاط اللقاء (DEC28) بهجرة أمامية، والهجرتان القديمتان باقيتان بلا تعديل:

| ما حُذف | التفاصيل |
| --- | --- |
| الجداول | `public.meetup` و`public.meeting_point`، وعمودا `location_id` في `public.listing` و`public.wanted_request`، وعمود `meetups` في `public.notification_preference` |
| الدوال والمشغّلات | كل دالة `meetup` (الاقتراح والقرار والإلغاء والانتهاء والتذكير والقراءات) و`app.active_meeting_points()`، ومشغّلات اللقاء الأربعة |
| الأنواع | `meetup_status` و`meetup_cancel_reason` و`meeting_point_kind`، والقيمة `meetup` من `message_type` و`notification_context_type` (أُعيد بناء النوعين، فأُسقطت `app.notify` و`app.my_notifications` وأُعيد إنشاؤهما) |
| البيانات | رسائل `meetup` وبطاقاتها، وإشعاراتها ورسائل بريدها في الطابور، ومهام `meetup.expire` و`meetup.remind`، وسجلات التكرار لمساراتها، وأحداث `meetup.*` في `app.notification_event` ومجموعة البريد `meetups` |
| ما أُعيد إنشاؤه | دوال القراءة والكتابة التي كانت تقرأ المكان (النشر والتعديل والسوق وصفحات الإعلان والطلب وملفات الأعضاء والمفضلة، و`app.me()` وتفضيلات الإشعارات وغيرها) بنفس الصلاحيات وبلا المكان، ودوال الحظر والإلغاء بلا فرع اللقاء |

- **صفحة المحادثة:** سطر سلامة واحد (`conversations.safety`) بدل بطاقات اللقاء.
- **اختبار:** `DEC96 no meetup or meeting-point object remains` في `tests/integration/catalog.test.ts` يفحص `pg_catalog`.

## الحظر (المهمة 5.7، DEC95)

`20261202180000_blocks.sql`، وتفاصيلها في `plan/task-5.7.md`.

| الكائن | العمل |
| --- | --- |
| `public.block` | (الحاظر، المحظور) مفتاح، ولا حظر للنفس (CHECK). RLS بلا صلاحية للمتصفح. لا يُحذف بالتتالي من `auth.users` (RET06) |
| `app.pair_blocked(a, b)` | داخلية: حظر في أي اتجاه |
| `app.block_member(user)` | API062 لـ `souq_web`: الطرف الآخر في محادثة مشتركة فقط (`NOT_FOUND`)، والنفس `SELF_ACTION`، ثم أقفال الحسابات ثم `app.lock_pair`، والتكرار بلا حساب، ثم `DEC95:hour` (30)، ثم الإدراج وإلغاء العروض المعلّقة واللقاءات المقترحة والمقبولة المستقبلية بالسبب `blocked` تحت قفل المحادثات، بلا إشعار (DEC95 هـ)، ثم `context.changed` |
| `app.unblock_member(user)` | API063: يحذف حظر المتصل فقط، بنفس الأقفال والحد، ولا يعيد ما أُلغي |
| `app.my_blocks(after_key, after_id, limit)` | API064: قائمة المتصل وحده، الأحدث أولاً، والمخفي بالاسم فقط |
| `app.refuse_blocked_pair()` | مُشغّل `BLOCKED` (422) على إدراج المحادثة، والرسالة من عضو، وصورة المحادثة، وانتقال العرض إلى `accepted`. يعمل بعد أقفال الدالة، فالسباق محكوم بقفل الزوج |
| `app.contact_blocked(listing, wanted)` | DEC95 ج: هل يعطّل الحظر «تواصل» للعضو على هذا السياق (لا محادثة له عليه بعد). false للزائر |
| `app.conversation_detail()` | `blocked` للطرفين و`blocked_by_me` للحاظر وحده |
| `app.realtime_topic_allowed()` | يرفض قناة المحادثة ما دام الحظر قائماً في أي اتجاه (DEC92) |

- **ما يبقى مسموحاً (UC14):** القراءة ومؤشر القراءة، وسحب العرض ورفضه. ورسالة النظام لا تُفحص.
- **6.1 (الصفقات):** إنشاء الصفقة يُفحص بـ `app.pair_blocked`، وتأكيد الصفقة الموجودة يبقى مسموحاً (DEC12، DEC39).
- **7.2 (البلاغات):** البلاغ لا يفحص الحظر (UC15).
- **لا تدقيق ولا إشعار** للحظر ولا لإلغاءاته (DEC95 هـ وو).

## قواعد المراجعة m1 (DEC97 وDEC98 وDEC101 وDEC102)

`20261211090000_m1_rules.sql`، وتفاصيله في `plan/task-m1.md`:

- **DEC97:** الإعلان من 0 إلى 10 صور في `app.publish_listing` و`app.update_listing`، وحُذف المُشغّل المؤجل `listing_images_required`. إعلان بلا صور لا يُنشئ مهمة `media.publish`، والتعديل إلى قائمة فارغة يفصل الصور 24 ساعة (RET01).
- **DEC98:** كل مبلغ بالريال الصحيح، ويُخزَّن بالهللات: CHECK `listing_price_whole_riyals` و`wanted_budget_whole_riyals` و`offer_amount_whole_riyals` (`% 100 = 0`)، والدوال ترفض الكسر بـ `too_many_decimals`. المبالغ المخزنة من قبل قُرّبت صراحة إلى أقرب ريال (والموجب دون نصف ريال صار ريالاً واحداً).
- **DEC101:** الطلب ينتهي بعد 30 يوماً، ولا يبقى نشطاً بعد اليوم 60 (CHECK `wanted_lifetime`)، وإعادة الفتح تنتهي بالأقرب من الإعادة + 30 والإنشاء + 60.
- **DEC102:** `app.save_favorite` يرفض إعلان العضو نفسه بـ `SELF_ACTION`، وحُذفت المفضلات القديمة منه، و`app.favorite_flags` يعيد `(listing_id, own)` ليترك الخادم `is_favorite` في إعلان القارئ نفسه.

## الصفقات (المهمة 6.1، DEC106)

`20261212120000_deal_message_type.sql` (قيمة `deal` في `message_type` في هجرة وحدها، لأن القيمة الجديدة لا تُستعمل في معاملة إضافتها) و`20261212120100_deals.sql`، وتفاصيلهما في `plan/task-6.1.md`. **الموقع لا يستقبل أي دفع:** الصفقة توثيق لما تم بين الطرفين (FR36، BR12).

| الكائن | العمل |
| --- | --- |
| `public.deal` | بطاقة صفقة لرسالة من نوع `deal` (بلا نص) أرسلها البائع في محادثتها. RLS بلا صلاحية للمتصفح (DEC77). القيود: سياق واحد بالضبط (`deal_one_context`، TC78)، وطرفان مختلفان، و`expires_at = created_at + 7 أيام` (DEC16)، وكل حالة بأعمدتها (`deal_state_columns`)، و**فهرسان فريدان جزئيان: صفقة غير ملغاة واحدة لكل إعلان أو طلب** (`deal_one_per_listing` و`deal_one_per_wanted`، BR35، مسجّلان `STATE_CONFLICT` في `UNIQUE_CONSTRAINT_ERRORS`). المُشغّلات: `deal_binding` (الرسالة والأطراف والسياق من المحادثة)، و`deal_transition_guard` (تغيير واحد من `pending` مع `version + 1`، ولا يغيّر الأوقات)، و`deal_refuse_blocked` (BR30 عند الإنشاء فقط)، و`deal_realtime` (`deal.changed`) |
| `app.deal_status_at` و`app.deal_reason_at` | DEC106 ز: المعلّقة بعد `expires_at` ملغاة بالسبب `timeout` في كل قراءة وكتابة (كـ DEC87 وDEC93) |
| `app.create_deal(conversation, key)` | API066 لـ `souq_web`: `Idempotency-Key`، وترتيب الفصل 07 (الحسابان، ثم `app.lock_pair`، ثم السياق FOR UPDATE، ثم المحادثة)، والبائع وحده (`FORBIDDEN`)، والمشتري ظاهر، والحظر `BLOCKED`، والسياق يقبل صفقة (`app.deal_context_open`: إعلان نشط أو مبيع خلال 30 يوماً من `sold_at` وغير مؤرشف ولا مخفي، وطلب حسب DEC40) وإلا `CONTEXT_CLOSED`، وصفقة غير ملغاة على السياق من أي محادثة `STATE_CONFLICT`، ثم `DEC106:hour` (10 في الساعة، حد نجاح). البائع يؤكد مع الإنشاء |
| `app.confirm_deal(deal, expected_version)` | API069: المشتري وحده، والنسخة والحالة وإلا `STATE_CONFLICT`، وبعد الأيام السبعة `DEADLINE_PASSED`، والبائع ظاهر. يكمل الصفقة: الإعلان النشط يصير `sold` والطلب النشط `found`، وغيرهما يبقى (DEC106 ب). الحظر لا يمنعه |
| `app.cancel_deal(deal, expected_version)` | API070: أيٌّ من الطرفين، والسبب `by_seller` أو `by_buyer` من المتصل (DEC56). الحظر لا يمنعه |
| `app.cancel_deal_rows(ids, reason, cause)` و`app.cancel_pending_for_account()` | DEC39: تلغي صفقات الحساب المعلّقة بالسبب `account_restricted` مع العروض، وتُشعر الطرف الآخر |
| `app.expire_deals(limit)` | `deal.expire` لـ `souq_worker` كل 15 دقيقة: تكتب الإلغاء بـ `timeout` وتُشعر الطرفين داخل الموقع (`deal.expired`) |
| القراءات | `app.conversation_deals()` (بطاقات API054)، و`app.deal_detail()` (API066 إلى API070)، و`app.my_deals()` (API067)، لطرفي المحادثة فقط. و`app.conversation_detail()` تضيف `deal_open` و`deal_exists` و`deal_here` (القدرة، وسطر «بِيع هذا الإعلان» في المحادثات الأخرى: إضافة المالك 1) |
| الأحداث | `deal.created` للمشتري و`deal.completed` للبائع (بريد مجموعة «الصفقات» الاختيارية)، و`deal.cancelled` للطرف الآخر و`deal.expired` للطرفين (داخل الموقع فقط). النص ثابت بلا اسم ولا مبلغ. و`deal.changed` بحقول العقد فقط |

| فلتر «صفقاتي» (DEC107) | `app.member_deal_rows` (هجرة `20261215090000_deal_expired_filter.sql`): `expired` الملغاة بالسبب `timeout` الآن، و`cancelled` الملغاة بغيره، فلا تظهر صفقة تحت فلترين. الشارة «منتهية» من `dealBadge` (`@souq/domain`)، والحالة المخزّنة كما هي |

- **أدوات الاختبار:** `pastDue` في `tests/integration/deals.test.ts` يرجّع أيام الصفقة السبعة والمُشغّلات معطّلة في معاملته وحدها (`deal_transition_guard` يرفض تغيير الأوقات).

## التقييمات (المهمة 6.2، DEC108)

`20261215120000_reviews.sql`، وتفاصيلها في `plan/task-6.2.md`.

| الكائن | العمل |
| --- | --- |
| `public.review` | تقييم واحد لكل طرف في صفقة مكتملة (`review_once` فريد على `(deal_id, author_id)`، BR18، TC51، مسجّل `STATE_CONFLICT` في `UNIQUE_CONSTRAINT_ERRORS`). RLS بلا صلاحية للمتصفح. القيود: نجوم صحيحة 1 إلى 5 (TC50)، وتعليق اختياري بعد NFC والتشذيب، 1 إلى 500 محرف، بلا `\r` ولا محارف تحكم (`review_comment_rules`، DEC108 هـ)، و`subject_role` `seller` أو `buyer`. المُشغّلات: `review_binding` (الصفقة مكتملة، والكاتب والمقيَّم طرفاها، والدور منها)، و`review_guard` (**لا حذف ولا تعديل** إلا عمودي الإشراف مع `version + 1`، القيد `review_immutable`، DEC108 ح) |
| `app.review_shown()` و`app.review_public()` | DEC108 أ: يظهر التقييم حين يقيّم الطرف الآخر أو بعد 14 يوماً من `completed_at` (`app.review_publishes_at`)، محسوباً عند كل قراءة بلا مهمة خلفية. والعام: ظاهر وغير مخفي بالإشراف |
| `app.create_review(deal, rating, comment, key)` | API071 لـ `souq_web`: `Idempotency-Key`، ثم الحسابان، ثم `app.lock_pair`، ثم الصفقة FOR UPDATE. طرف ثالث `NOT_FOUND`، وصفقة غير مكتملة أو تقييم سابق `STATE_CONFLICT`، وبعد 30 يوماً من الاكتمال `DEADLINE_PASSED`. الحظر لا يمنعه (DEC108 ج). يُشعر المقيَّم داخل الموقع (`review.received`، سياق `deal`، مفتاح `review.received:<id>`، بريد مجموعة «التقييمات» الاختيارية) بنص ثابت بلا نجوم ولا تعليق |
| القراءات | `app.deal_reviews_for(deals)` (لطرفي الصفقة: تقييمه وما وصله، ومحتوى ما وصله بعد ظهوره فقط)، و`app.member_ratings(profiles)` (العدد والمتوسط بمنزلة عشرية من العامة فقط، للملفات الظاهرة)، و`app.profile_reviews(profile, after_key, after_id, limit)` (API019، الأحدث أولاً، وحالة الكاتب: `deleted` بلا اسم، و`hidden` باسمه فقط، و`visible`). أعمدة `rating_count` القديمة في قراءات الملف والإعلان والطلب تبقى صفراً، والخادم يقرأ `app.member_ratings` في المعاملة نفسها (`lib/reviews/ratings.ts`) |

- **أدوات الاختبار:** `completedDaysAgo` في `tests/integration/reviews.test.ts` يرجّع أوقات الصفقة وتقييماتها والمُشغّلات معطّلة في معاملته وحدها.

## لوحة الإدارة والأدوار (المهمة 7.1، DEC109)

`20261217090000_admin_roles.sql`، وتفاصيلها في `plan/task-7.1.md`. لا MFA في المرحلة الأولى (DEC109 ب): أماكن فحص `aal2` معلّمة بـ `DEC109` في `app.staff_role_check` و`staffDenial` (`apps/web/lib/auth/guards.ts`).

| الكائن | العمل |
| --- | --- |
| `public.role_grant` | عمود `revoke_reason`، والقيدان `role_grant_revoke_reason` (السحب بسببه وفاعله معاً) و`role_grant_granter` (المالك وحده بلا مانح). المُشغّل `role_grant_guard` (SEC02، DEC109 د وهـ): لا حذف، ولا إدراج لدور المالك، ولا سحب له، والتعديل الوحيد سحب واحد. **منفذ الصيانة:** `set_config('app.role_maintenance', 'on', true)` في المعاملة نفسها، لـ `postgres` وحده (التهيئة، والاختبارات، وتغيير المالك اليدوي بقرار جديد، `ops/runbooks/admin-bootstrap.md`) |
| `app.admin_session` | DEC38 وDEC109 ج: جلسة إدارة واحدة لكل جلسة Supabase Auth (`session_id` من المطالبات)، تبدأ فقط خلال دقائق التحقق الخمس، وتنتهي بعد 8 ساعات من بدئها أو 30 دقيقة بلا طلب إدارة أو بسحب آخر دور (`end_reason`: `expired`، `idle`، `role_revoked`). الجلسة المنتهية لا تعود في جلسة Auth نفسها: إدخال كلمة المرور (`freshSignIn`) يفتح جلسة Auth جديدة. RLS بلا صلاحية |
| `app.staff_actor(owner_only)` و`app.staff_read_actor(owner_only)` | أول كل دالة إدارة: العضو النشط، ثم الدور (`FORBIDDEN`)، ثم جلسة إدارة حية (`ADMIN_SESSION_EXPIRED`). الأولى تحدّث `last_seen_at`، والثانية STABLE للقراءات |
| `app.admin_session_touch(may_start)` | لـ `souq_web`: يبدأ الجلسة أو يُبقيها أو يسجّل نهايتها، ويُرجع `live` أو `expired` أو `none` بلا خطأ، فتُحفظ النهاية. يسجّل `admin.session_started` و`admin.session_ended` في التدقيق. الخادم ينادي به في معاملة مستقلة قبل كل صفحة أو API إدارة (`lib/admin/session.ts`) |
| `app.bootstrap_owner(email)` | DEC109 د لـ `postgres` وحده (`pnpm admin:bootstrap-owner <email>`)، والسبب المحفوظ العلامة `owner_bootstrap` (لا تُعرض: اللوحة تعرض «التهيئة الأولى للمالك» من i18n، `20261218090000_owner_bootstrap_reason.sql`): مرة واحدة (أي صف مالك سابق `STATE_CONFLICT`)، لحساب موجود (`NOT_FOUND`) نشط (`ACCOUNT_RESTRICTED`)، مع `role.bootstrap_owner` في التدقيق |
| `app.role_grants(user)` | API100 للمالك: المنح والسحب بالأسماء، بلا بريد، النشط أولاً ثم الأحدث، 500 صف |
| `app.grant_role(user, role, reason)` و`app.revoke_role(user, role, reason)` | API101 وAPI102 للمالك مع `platform_owner_reauth`: دور المشرف وحده (`FORBIDDEN` لغيره)، والسبب 1 إلى 2000 (`app.admin_reason`)، والنفس `SELF_ACTION`، وعضو غير نشط `VALIDATION_FAILED` على `user_id`، والتكرار `STATE_CONFLICT` (`role_grant_one_active` مسجّل). RL12: 60 كتابة إدارة في الدقيقة (`RL12:minute`). مع التدقيق `role.grant`/`role.revoke` والإشعار `role.granted`/`role.revoked` (نص ثابت بلا سبب، بلا بريد). سحب آخر دور ينهي جلسة الإدارة (`role_revoked`) ويبقى العضو مسجّلاً (DEC109 و) |

- **أدوات الاختبار:** `makeOwner` في `tests/integration/admin-roles.test.ts` و`tests/e2e/admin.spec.ts` يُدرج المالك بمنفذ الصيانة، و`afterAll` يحذف منح أعضاء الاختبار بالمنفذ نفسه.

## واتساب البائع (مهمة wa، DEC105)

- **الجدول:** `public.member_whatsapp` (صف واحد لكل عضو: الدولة، الرقم بصيغة E.164، `enabled` مطفأ افتراضياً، `version`). RLS مفعّل بلا أي منح: لا يقرؤه المتصفح ولا Realtime، ولا تُرجعه أي دالة قراءة غير `app.my_whatsapp()` لصاحبه.
- **الدوال:** `app.my_whatsapp()` (API121)، و`app.set_whatsapp(country, e164, enabled, expected_version)` (API122: `expected_version` = 0 حين لا رقم، الرقم الفارغ يحذف الصف، الطلب الذي لا يغيّر شيئاً يُرجع النسخة نفسها ولا يُحسب، والتغيير الحقيقي يُحسب في `DEC105:hour` = 10)، و`app.whatsapp_state(conversation)` (STABLE، بلا رقم: `available` للمشتري، `after_reply` قبل أول رسالة من البائع، `shown` للبائع، `none`؛ لا صف لطرف ثالث)، و`app.whatsapp_link(conversation)` (API123: `NOT_FOUND` إلا في حالة `available`، و`DEC105:link` = 30 في الساعة، يُرجع الرقم والعنوان الحالي للإعلان أو الطلب). التحقق من صحة الرقم لدولته في الخادم (`parseWhatsAppNumber`، libphonenumber-js)، والقاعدة تفحص صيغة E.164 فقط.
- **الشروط كلها في `app.whatsapp_state_for` (داخلية):** رقم مفعّل للبائع، وللبائع رسالة في المحادثة، ولا حظر بين الطرفين (`app.pair_blocked`)، ولا طرف مخفي (`hidden_from_public`: الإيقاف والحظر وطلب الحذف). البائع هو صاحب الإعلان أو المجيب على الطلب، من سياق المحادثة لا من الطلب.
- **الحذف:** المُطلق `account_control_whatsapp` يحذف الرقم عند تعيين `deletion_requested_at` (DEC105 h)، فاسترجاع الحساب لا يُعيده.
- **لا يصل الرقم** إلى البريد أو الإشعارات أو السجل أو التدقيق، ولا إلى قراءة المحادثة (API053 بلا حقل واتساب؛ الحالة تُقرأ لصفحة المحادثة وحدها في المعاملة نفسها).

## البلاغات من جهة العضو (المهمة 7.2، DEC110)

- **الجداول:** `public.report` (المبلّغ، نوع الهدف ومعرّفه، العضو خلف الهدف `target_user_id`، السبب، التفاصيل، `target_label` لقطة الاسم أو العنوان، الحالة، `version`) و`public.report_evidence` (حتى 11 صفاً لكل بلاغ، `content` jsonb، `media_ids`، لا تتغير: المُطلق `report_evidence_no_update`). RLS مفعّل بلا أي منح. القيود: `report_reason_fits` (السبب يناسب النوع، `app.report_reason_allowed`، الجدول في DEC110 ن)، وقواعد التفاصيل (NFC ومقصوصة، 1 إلى 2000، و10 على الأقل مع `other`)، و`closed_at` مع `actioned`/`dismissed` فقط، ولا بلاغ عن النفس (`report_not_self`).
- **الدوال:** `app.create_report(type, target, reason, details, key)` (API073، Idempotency-Key): يتحقق من ظهور الهدف للمبلّغ بقواعد القراءة العامة نفسها (`public_listing_visible`، `public_wanted_visible`، طرف المحادثة، رسالة الطرف الآخر النصية أو المصوّرة، تقييم ظاهر `review_public`، ملف ظاهر)، وإلا `NOT_FOUND` واحد؛ محتواه هو `SELF_ACTION`. قفل ملف المبلّغ ثم صف الهدف FOR SHARE (لا قفل لملف العضو المُبلَّغ عنه). الهدف نفسه خلال 24 ساعة يُرجع البلاغ الأول بلا عدّ (`duplicate`)؛ RL10 = 10 بلاغات جديدة في 24 ساعة متحركة، تُعدّ من الصفوف. الأدلة في المعاملة نفسها (DEC43 وDEC60). `can_block` للمحادثة والرسالة والعضو فقط، حين توجد محادثة مشتركة ولا حظر من المبلّغ. التدقيق `report.created` بلا سبب أو نص.
- **قراءة المبلّغ:** `app.my_reports(status, after_key, after_id, limit)` (API074) و`app.my_report(id)` (API075) بأسماء أعمدة، بكلمات المبلّغ: `received`، `in_review`، `closed` مع `action_taken`/`no_violation`؛ بلا تفاصيل أو أدلة. `app.deal_received_review_ids(deals)`: معرّف تقييم الطرف الآخر الظاهر في صفقات العضو، لزر «أبلغ» في صفحة الصفقة.
- **صور الأدلة:** `app.report_media_access(media, report)` (API041 `report_id`): للمشرف والمالك في جلسة إدارة حية فقط (`app.staff_actor`)، وصورة في أدلة ذلك البلاغ فقط، ويُدقَّق `report.evidence_viewed`. لا يصل العضو إليها، ولا المبلّغ.
- **الاحتفاظ (RET05):** `app.media_cleanup_claim` لا يحذف صورة منتهية يحملها بلاغ مفتوح أو أُغلق قبل أقل من 365 يوماً (`app.media_held_by_report`).
- **لا إشعار** للعضو المُبلَّغ عنه ولا يعرف بالبلاغ (BR17). المعالجة وقائمة المشرف في المهمة 7.3.
- **أدوات الاختبار:** `tests/integration/reports.test.ts`؛ بيانات المراجعة `seedReviewReports` (`scripts/review-listings.ts`) تَسِم صفوفها بـ `REVIEW_REPORT_MARK` في التفاصيل وتحذف الموسومة فقط.

## طابور البلاغات والقرارات (المهمة 7.3، DEC112، DEC113)

- **الجدول:** `public.moderation_log` (كيان ModerationAction في الفصل 08؛ الاسم `moderation_action` محجوز لنوع enum القائم): المراجع، والإجراء، والهدف، وصاحبه، والبلاغ، وسبب المراجع (للإدارة فقط)، والسبب الذي يصل للعضو `notice_reason`، ومدة الإيقاف ونهايته، والحالة السابقة للحساب (`previous_status`، `previous_until`) للتراجع اليدوي لاحقاً. بلا وصول للمتصفح. وفي `public.report`: `decision` و`decision_reason` و`notice_reason` و`decided_by` و`moderation_action_id`، وCHECK `report_decision_closed`.
- **من يراجع (DEC112 د):** `app.report_reviewer_allowed(reviewer, reporter, target_user)`: لا المبلّغ ولا العضو المعني، وقضية عن مالك أو مشرف للمالك وحده. كل قراءة وكتابة تبدأ بـ `app.staff_read_actor` أو `app.staff_actor` ثم هذا الشرط، وغيره `NOT_FOUND` واحد. `app.report_needs_reviewer` يعدّ للمالك وحده القضايا التي لا يراجعها أحد الآن.
- **القراءات (DEC77):** `app.admin_reports(status, assigned, after_key, after_id, limit)` (بلا status: المفتوحة الأقدم أولاً، والمغلقة الأحدث إغلاقاً أولاً)، و`app.admin_report_counts()`، و`app.admin_report(id)`، و`app.admin_report_evidence(id)`، و`app.admin_report_related(id)`، و`app.admin_report_reviewers(id)` (للمالك). فتح القضية `app.open_report_case(id)` يكتب `report.case_viewed` في كل مرة (SEC09).
- **الكتابات:** `app.assign_report(id, reviewer, version)` (المشرف لنفسه فقط، received ← in_review)، و`app.decide_report(id, decision, reason, notice_reason, version)`: يقفل حساب العضو ثم البلاغات المفتوحة على الهدف التي يحق للمراجع قرارها (الإعلان والطلب والتقييم والرسالة؛ العضو والمحادثة كل قضية وحدها)، ثم النسخة وRL12، ثم الإجراء عبر الدوال الداخلية `app.warn_member` و`app.hide_content` و`app.restrict_account`، ثم إغلاق كل بلاغ مع `report.decided` و`report.closed` لمبلّغه.
- **DEC113:** `app.restrict_account` يرفض بـ `STATE_CONFLICT` أي إيقاف أو حظر لحساب محظور، وإيقافاً لحساب موقوف لا ينتهي بعد الإيقاف الحالي؛ الحظر بعد الإيقاف مسموح للمالك ويحل محله. وآخر مالك نشط لا يُوقف ولا يُحظر (`FORBIDDEN`). الإيقاف والحظر يستدعيان `app.cancel_pending_for_account(user, 'account_restricted')` و`app.end_admin_sessions(user, 'account_restricted')`.
- **الإخفاء:** `moderation_hidden_at` على الإعلان والطلب والتقييم (المخفي من قبل `STATE_CONFLICT`)؛ الإعلان يطلب `media.publish` لسحب نسخه العامة.
- **الإشعارات:** `report.closed` (مجموعة البلاغات الاختيارية) للمبلّغ، و`moderation.warned` و`moderation.content_hidden` (داخلية) و`moderation.suspended` و`moderation.banned` (بريد مطلوب، لأن الموقوف لا يقرأ إشعاراته). `app.my_notifications` و`app.notification_email` يرجعان السبب الذي اختاره المراجع ونهاية الإيقاف ونتيجة البلاغ، ولا يرجعان سبب المراجع.
- **انتهاء الإيقاف:** القراءات تعامل الإيقاف المنتهي كنشط عبر `app.account_state_at`، و`hidden_from_public` يعود بمهمة 7.4 `account.suspension_expire`.
- **أدوات الاختبار:** `tests/integration/admin-reports.test.ts`؛ بيانات المراجعة `seedReviewCases` من حسابات `REVIEW_CASE_REPORTERS` (بلا دور) وتحذف صفوفها فقط.

## إجراءات الحسابات (المهمة 7.4، DEC114)

- **من يرى من (DEC114 أ):** `app.admin_account_visible(staff, member)`: المالك كل الأعضاء، والمشرف كل من لا دور له (فلا نفسه ولا مالكاً ولا مشرفاً). غيره `NOT_FOUND` واحد. `app.has_open_report_on(staff, member)`: المشرف صاحب البلاغ المفتوح لا يتخذ إجراءً مباشراً (DEC114 و)، والمالك مستثنى.
- **القراءات (DEC77):** `app.admin_accounts(name, member, email, state, after_key, after_id, limit)` (API087: واحد على الأكثر من الثلاثة، وبلا أي منها المقيّدة الآن فقط، بلا بريد، والبحث بالبريد كاملاً للمالك)، و`app.admin_account(id)` (البريد للمالك فقط)، و`app.admin_account_reports(id)` (القضايا المفتوحة التي يحق للمراجع فتحها)، و`app.admin_account_history(id, limit)` (إجراء أغلق بلاغ القارئ نفسه يظهر بلا مراجع ولا سبب، TC76). `app.open_admin_account(id)` يدقّق كل فتح `account.viewed`. `app.my_restriction()` للعضو المقيّد: `notice_reason` وحده لصفحة `/restricted` (DEC114 م، BR17).
- **الكتابة:** `app.act_on_account(id, action, days, reason, notice_reason, version)` (API088) فوق `app.warn_member` و`app.restrict_account` من 7.3 و`app.lift_restriction` (داخلية: الحساب نشط، و`reversed_at` على الإجراء المرفوع، ولا يعود إيقاف سابق للحظر ولا ما ألغاه DEC39). التحذير المباشر يرفع `account_control.version`، فالإرسال المكرر 409. لا يغلق أي إجراء بلاغاً.
- **الانتهاء:** `app.expire_suspensions(limit)` لـ `souq_worker` (المهمة `account.suspension_expire` كل 15 دقيقة، `SKIP LOCKED`): الحساب نشط، والمُطلق يُظهره إلا إن كان ينتظر الحذف، وإشعار `moderation.suspension_ended` داخل الموقع مرة لكل نهاية.
- **الأحداث:** `moderation.unsuspended` و`moderation.unbanned` (بريد مطلوب)، بنص ثابت بلا سبب ولا مراجع.
- **أدوات الاختبار:** `tests/integration/admin-accounts.test.ts`؛ بيانات المراجعة `seedReviewAccounts` (بعد `seedReviewCases`) و`pnpm review:shots <url> --only=accounts`.

## إشراف المحتوى والأسماء المحجوزة (المهمة 7.5، DEC115)

- **من يرى ويتصرف:** `app.content_owner_visible(staff, owner)`: المالك كل المحتوى، والمشرف محتوى من لا دور له ومحتوى نفسه (قراءة فقط). التقييم بعد ظهوره فقط (DEC108 أ). غيره `NOT_FOUND` واحد. محتوى النفس `SELF_ACTION`، ومشرف له بلاغ مفتوح على صاحبه أو محتواه `FORBIDDEN`.
- **الكتابة:** `app.moderate_content(type, id, action, reason, notice_reason, version)` (API090 وAPI116 وAPI117) فوق `app.hide_content` من 7.3 و`app.unhide_content` الداخلية. إخفاء محتوى عليه قضية مفتوحة يستطيع القارئ مراجعتها `STATE_CONFLICT`: القرار من القضية (DEC115 د). و`app.moderate_profile(id, action, reason, notice_reason, version)` (API118، بنسخة الملف لا الحساب) فوق `app.reset_display_name` و`app.remove_avatar` الداخليتين.
- **الرفع:** يعود المحتوى بحالته الآن. العروض الملغاة لا تعود، والصفقة المعلّقة لم تُمس، والطلب المنتهي أثناء الإخفاء يعود مغلقاً. `app.running_hide(type, id)` هو الإخفاء القائم، ومنه السبب الذي يراه صاحبه.
- **قرار إخفاء على محتوى مخفي (إصلاح):** `app.decide_report` يغلق القضية بالإخفاء القائم، بلا إجراء ثانٍ ولا إشعار ثانٍ. وقرارا القضية الجديدان `reset_display_name` و`remove_avatar` لقضية العضو فقط.
- **التقييم المخفي (إصلاح):** `app.deal_reviews_for` لا يعطي من قُيّم النجوم ولا التعليق (`received_hidden`)، ويعطي الكاتب السبب (`mine_hidden_reason`).
- **القراءات (DEC77):** `app.admin_contents` (API089 وتبويبات الصفحة)، و`app.admin_content` و`_reports` و`_history`، و`app.moderatable_targets(type, ids)` («راجع في الإدارة»؛ لا صف لمن لا دور له، وبلا جلسة إدارة)، و`app.my_hidden_content(type, ids)` (السبب لصاحبه). كل فتح يُدقَّق: `app.open_admin_content` (`content.viewed`) و`app.content_image_access` (`content.image_viewed`، لأن نسخ المخفي العامة أُزيلت).
- **الأسماء:** `app.display_name_reserved(name)` القاعدة نفسها في `packages/domain/src/account/reserved-names.ts`، و`tests/integration/reserved-names.test.ts` يقارنهما: أي تغيير في واحد يكون في الاثنين، بهجرة جديدة. يرفضها مُطلق التسجيل و`app.update_profile` عند تغيير الاسم فقط، فالحسابات القائمة لا تتأثر. والاسم الذي أزالته الإدارة (`moderation_log.previous_name`، للإدارة فقط) لا يعود لصاحبه. المهمة 8.1 تحذفه مع بيانات الحساب.
- **الأحداث:** `moderation.content_unhidden` و`moderation.name_reset` و`moderation.avatar_removed`، داخل الموقع فقط. `app.my_notifications` يعطي وجهة إشعار المحتوى (`notice_tab`، `notice_deal_id`).
- **أدوات الاختبار:** `tests/integration/admin-content.test.ts`؛ بيانات المراجعة `seedReviewContent` و`pnpm review:shots <url> --only=content`.

## الحذف النهائي ومدد الاحتفاظ (المهمة 8.1، DEC119)

- **المستحق:** `app.due_*(now, id)` (داخلية): شرط واحد لكل نوع، يستعمله العدّ والحذف معاً. الاستعمال مع معرّف يفحص صفاً واحداً.
- **`app.retention_purge(type, cap, delete)`** لـ `souq_worker`: يعدّ دائماً، ويحذف فقط مع `delete` وإن لم يتجاوز المستحق الحد (`over_limit`). الأنواع في `apps/worker/src/retention/types.ts`.
- **`app.accounts_due()`** و**`app.purge_account(id)`** لـ `souq_worker`: حساب واحد في معاملة. يفحص الموعد والدور من جديد تحت القفل، ويرجع `false` إن لم يعد مستحقاً. يحذف صفوف `auth` وكل ما يخص العضو، ويبقى `profile` باسم «عضو سابق». التدقيق `account.purged` بالرقم الداخلي فقط.
- **`content_erased_at`** على `listing` و`wanted_request`: صف مُحي نصه، باقٍ لأن محادثة أو بيعة تشير إليه، ولا يظهر في أي قائمة. يُحذف حين لا يشير إليه شيء.
- **السجل الفارغ:** `conversation.archived_at`: محادثة حُذفت رسائلها وبقيت لبيعتها. `rls.is_conversation_participant` ترفضها، و`app.start_conversation` تعيد استعمالها.
- **حارسا الحذف:** `review_guard` يسمح بحذف تقييم بيعة مستحقة فقط ومع `app.retention_purge`، و`report_evidence_guard` يسمح بتغيير الاسم إلى «عضو سابق» فقط ومع `app.account_purge`. كلاهما داخل المعاملة.
- **جدول جديد فيه بيانات عضو:** يُضاف إلى `app.purge_account`، وإلا فشل الاختبار TC59 في `account-purge.test.ts` إن كان الجدول في سيناريوه.

## دور النسخ الاحتياطي (المهمة 8.2، DEC120)

- `souq_backup`: `pg_read_all_data` و`BYPASSRLS`، ومعاملاته للقراءة فقط افتراضياً. لا يكتب ولا ينفذ أي دالة `app`. بلا كلمة مرور حتى يضعها المالك.
- النسخة بيانات فقط، والجداول من الهجرات. **جدول جديد فيه جلسات أو رموز مؤقتة يُضاف إلى `EXCLUDED_TABLES`** (`scripts/backup/dump.ts`).
- التجربة الكاملة `pnpm backup:drill`، والاختبارات الصغيرة `tests/unit/backup.test.ts` و`tests/integration/backup-role.test.ts`.

## schema `rls`

- دوال تستدعيها سياسات RLS: `security invoker` وSTABLE أو IMMUTABLE، و`set search_path = ''`. EXECUTE لـ `anon` أو `authenticated` صراحة لكل دالة.
- تقرأ ما تسمح به RLS للمتصل فقط (شرط المالك 3 على 2.1). مثال: `rls.has_role('moderator')`، و`rls.is_conversation_participant(id)` (المهمة 5.1).

## القوائم الثابتة (enum)

- الأنواع في `public`، والقيم نفسها في `packages/domain/src/enums.ts` والعقد. اختبارا `enums` يفشلان عند أي اختلاف.
- إضافة قيمة: هجرة `alter type ... add value`، مع تحديث `packages/domain` والعقد معاً (DEC48).

## أرقام لوحة الإدارة (المهمة م3، DEC117)

`app.admin_home_counts()` (قراءة، DEC77) لصاحب الدور في جلسة إدارة حية: البلاغات المفتوحة، والموقوفون الآن، والمخفي من الإعلانات والطلبات والتقييمات. **كل رقم يساوي ما تعرضه قائمته للشخص نفسه** (المشرف لا يُحسب له ما لا يفتحه)، والموقوف الذي انتهت مدته لا يُحسب قبل عمل المهمة الدورية. ومعها `moderator_active`: هل يوجد مشرف نشط (دوره قائم وحسابه نشط لا ينتظر الحذف)، وبها تظهر أدوات الإسناد أو تختفي (DEC117 م). الاختبار: `tests/integration/admin-home.test.ts`.

## الفحوص

| الأمر | ما يفحصه |
| --- | --- |
| `pnpm test:integration` | الفحص الشامل (`tests/integration/_harness/security.ts`) وكل اختبارات القاعدة |
| `pnpm db:lint` | أجسام دوال PL/pgSQL بإضافة plpgsql_check |
| `pnpm check:migrations` | الهجرات المدموجة لم تتغير |
| `pnpm check:supabase-images` | صور Supabase العاملة تطابق `supabase/images.lock.json` |
