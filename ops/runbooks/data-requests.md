# طلبات البيانات الشخصية

المهمة 7.8 (DEC118 ك، ف). دليل المالك للرد على من يطلب بياناته أو حذفها أو تصحيحها.

**المهلة:** 30 يوماً من وصول الطلب. لا ترسل أي بيانات قبل أن تتأكد من صاحب الحساب.

## 1. عند وصول أي طلب

1. اكتب في ملف خاص عندك (لا في المستودع): التاريخ، والبريد، والمطلوب، وتاريخ آخر يوم للرد.
2. أرسل الرد «أ. استلمنا طلبك» **إلى بريد الحساب نفسه**، ولو جاء الطلب من بريد آخر.
3. انتظر أن يرد صاحب الحساب من ذلك البريد بكلمة «أؤكد». هذا هو الإثبات. لا تطلب صورة هوية ولا كلمة مرور.
4. نفّذ القسم المناسب: نسخة (2)، أو تصحيح (3)، أو حذف (4)، أو اعتراض (5).
5. أرسل الرد المناسب من القسم 7، واكتب تاريخه في ملفك.

لا يرد من بريد الحساب؟ لا تنفذ شيئاً. وإن احتجت وقتاً أطول، فأخبره بالسبب قبل نهاية الثلاثين يوماً، ولك 30 يوماً أخرى فقط.

## 2. نسخة من بياناته

1. افتح Supabase، ثم المشروع، ثم **SQL Editor**. (محلياً: <http://127.0.0.1:54323>.)
2. الصق الأمر التالي كاملاً، وغيّر البريد في السطر الثاني فقط.
3. اضغط **Run**. تظهر خانة واحدة اسمها `data`. انسخ محتواها إلى ملف باسم `my-data.json`.
4. اقرأ الملف قبل إرساله. إن كان فارغاً (`NULL`)، فالبريد مكتوب خطأ أو لا حساب له.
5. أرسله مرفقاً مع الرد «ب»، ثم احذفه من جهازك.

<!-- export:start -->

```sql
with target as (
  select id from auth.users where email = lower('member@example.test')
)
select jsonb_pretty(jsonb_build_object(
  'account', (
    select jsonb_build_object('email', u.email, 'name', p.display_name, 'college', c.label_ar,
             'joined_at', p.joined_at, 'status', a.status, 'suspended_until', a.suspended_until,
             'deletion_requested_at', a.deletion_requested_at)
      from public.profile p
      join auth.users u on u.id = p.id
      join public.account_control a on a.user_id = p.id
      left join public.college c on c.id = p.college_id
     where p.id = t.id),
  'whatsapp', (
    select jsonb_build_object('number', w.e164, 'shown', w.enabled)
      from public.member_whatsapp w where w.user_id = t.id),
  'email_preferences', (
    select jsonb_build_object('offers', n.offers, 'deals', n.deals, 'reports', n.reports,
             'reviews', n.reviews)
      from public.notification_preference n where n.user_id = t.id),
  'policies', (
    select jsonb_agg(jsonb_build_object('policy', k.policy_type, 'version', k.policy_version,
             'at', k.acknowledged_at) order by k.acknowledged_at)
      from public.policy_acknowledgment k where k.user_id = t.id),
  'listings', (
    select jsonb_agg(jsonb_build_object('title', l.title, 'description', l.description,
             'price_riyals', l.price_minor / 100, 'status', l.status, 'created_at', l.created_at)
             order by l.created_at)
      from public.listing l where l.seller_id = t.id and l.content_erased_at is null),
  'wanted_requests', (
    select jsonb_agg(jsonb_build_object('title', w.title, 'description', w.description,
             'budget_riyals', w.budget_minor / 100, 'status', w.status,
             'created_at', w.created_at) order by w.created_at)
      from public.wanted_request w where w.requester_id = t.id and w.content_erased_at is null),
  'messages_sent', (
    select jsonb_agg(jsonb_build_object('conversation', m.conversation_id, 'type', m.type,
             'text', m.body, 'at', m.created_at) order by m.created_at)
      from public.message m where m.sender_id = t.id),
  'offers', (
    select jsonb_agg(jsonb_build_object('role', case when o.buyer_id = t.id then 'buyer' else 'seller' end,
             'amount_riyals', o.amount_minor / 100, 'status', o.status, 'at', o.created_at)
             order by o.created_at)
      from public.offer o where t.id in (o.buyer_id, o.seller_id)),
  'deals', (
    select jsonb_agg(jsonb_build_object('role', case when d.buyer_id = t.id then 'buyer' else 'seller' end,
             'status', d.status, 'created_at', d.created_at, 'completed_at', d.completed_at)
             order by d.created_at)
      from public.deal d where t.id in (d.buyer_id, d.seller_id)),
  'reviews_written', (
    select jsonb_agg(jsonb_build_object('stars', r.rating, 'comment', r.comment, 'at', r.created_at)
             order by r.created_at)
      from public.review r where r.author_id = t.id),
  'favorites', (
    select jsonb_agg(jsonb_build_object('listing', l.title, 'at', f.created_at) order by f.created_at)
      from public.favorite f join public.listing l on l.id = f.listing_id where f.user_id = t.id),
  'blocked_members', (
    select jsonb_agg(jsonb_build_object('name', p.display_name, 'at', b.created_at) order by b.created_at)
      from public.block b join public.profile p on p.id = b.blocked_id where b.blocker_id = t.id),
  'reports_sent', (
    select jsonb_agg(jsonb_build_object('about', r.target_type, 'reason', r.reason,
             'details', r.details, 'status', r.status, 'at', r.created_at) order by r.created_at)
      from public.report r where r.reporter_id = t.id),
  'actions_on_account', (
    select jsonb_agg(jsonb_build_object('action', g.action, 'reason', g.notice_reason,
             'until', g.ends_at, 'at', g.created_at) order by g.created_at)
      from public.moderation_log g where g.target_user_id = t.id),
  'images_count', (
    select count(*) from public.media_asset i where i.owner_id = t.id and i.purged_at is null)
)) as data
from target t;
```

<!-- export:end -->

الأمر يقرأ فقط ولا يغيّر شيئاً. وترك عمداً ما يخص غيره: رسائل الطرف الآخر، ومن أبلغ عنه، وملاحظات الإدارة. إن سأل عن تقييم وصله، فهو ظاهر في ملفه العام. وإن طلب صوره، فيستطيع تنزيلها من إعلاناته ومحادثاته.

## 3. التصحيح

1. الاسم والكلية والصورة والبريد ورقم واتساب: يعدّلها بنفسه من «حسابي». أرسل له الطريق.
2. نسي كلمة المرور؟ «نسيت كلمة المرور» في صفحة الدخول.
3. **لا تغيّر بريد أي حساب بيدك** (DEC80). وإن فقد بريده فلا طريق لإثبات أن الحساب له، فأرسل الرد «ج» بهذا السبب.
4. الرسائل والتقييمات المرسلة لا تُعدّل. يكتب رسالة جديدة، ويطلب الحذف حسب القسم 4.

## 4. الحذف

**حسابه يعمل:** أرسل له الطريق: «حسابي»، ثم «حذف الحساب». لا تحذفه بيدك.

**حسابه موقوف أو محظور:** لا يستطيع الحذف من الموقع، فنفّذه أنت:

1. افتح **SQL Editor** كما في القسم 2.
2. الصق الأمر كاملاً، وغيّر البريد في السطر الثالث فقط.
3. اضغط **Run** مرة واحدة. النجاح: `Success`. أي رسالة خطأ تعني أن شيئاً لم يتغير.
4. أرسل الرد «ب». يصله أيضاً بريد من الموقع بالموعد النهائي.

<!-- delete:start -->

```sql
do $$
declare
  v_email text := 'member@example.test';
  v_id uuid;
begin
  select u.id into v_id from auth.users u where u.email = lower(v_email);
  if v_id is null then
    raise exception 'لا يوجد حساب بهذا البريد';
  end if;
  if app.holds_staff_role(v_id, false) then
    raise exception 'لا يمكن حذف حساب له دور في الإدارة. يُسحب الدور أولاً.';
  end if;
  update public.account_control
     set deletion_requested_at = app.app_now(), version = version + 1, updated_at = app.app_now()
   where user_id = v_id and deletion_requested_at is null;
  if not found then
    raise exception 'طلب الحذف مسجّل من قبل';
  end if;
  perform app.cancel_pending_for_account(v_id, 'account_restricted');
  perform app.audit('account.deletion_requested', 'profile', v_id, null, '{"by": "owner"}');
  perform app.notify(v_id, 'account.deletion_requested', 'account', v_id,
    'account.deletion_requested:' || floor(extract(epoch from app.app_now()))::bigint);
end;
$$;
```

<!-- delete:end -->

الحذف النهائي يتم وحده خلال 24 ساعة بعد نهاية الثلاثين يوماً، **بشرط أن يكون `RETENTION_MODE=delete` في العامل.** القيمة `count` تعدّ ولا تحذف شيئاً.

**حساب له دور في الإدارة:** يرفضه الأمر، وترفضه صفحة الحذف. اسحب الدور من `/admin/roles` أولاً.

**متى ترفض حذف شيء بعينه؟** إذا كان دليلاً في بلاغ مفتوح، أو طلبته جهة رسمية، أو كان عند الطرف الآخر (رسالة أو بيعة) ومدته في سياسة الخصوصية لم تنته. أرسل الرد «ج» بالسبب، ونفّذ الباقي.

## 5. الاعتراض على قرار إدارة

1. افتح `/admin`، ثم الأعضاء، وابحث عن بريده. اقرأ سجل القرارات.
2. خذ القرار من جديد: هل السبب صحيح، وهل المدة مناسبة؟
3. القرار خطأ؟ ارفعه من الصفحة نفسها (رفع الإيقاف أو الحظر أو إظهار المحتوى).
4. أرسل الرد «د». لا تذكر من أبلغ عنه أبداً، ولا أن هناك بلاغاً.

## 6. إذا تسربت بيانات

1. **أوقف التسرب:** غيّر المفتاح أو كلمة المرور المتأثرة (`ops/runbooks/secrets.md`).
2. **اكتب ما تعرفه:** متى عرفت، وماذا تسرب، وكم عضواً، وماذا فعلت.
3. **خلال 72 ساعة من علمك:** أبلغ سدايا من منصة حوكمة البيانات الوطنية <https://dgp.sdaia.gov.sa>، إن كان التسرب قد يضر الأعضاء أو بياناتهم. لا تنتظر اكتمال المعلومات.
4. **بلا تأخير:** أرسل لكل عضو متأثر ما حدث، وأي بيانات، وماذا يفعل (مثل تغيير كلمة المرور)، وبريد التواصل.
5. احتفظ بما كتبته.

## 7. ردود جاهزة

انسخ الرد وغيّر ما بين القوسين [ ] فقط.

### أ. استلمنا طلبك

> **الموضوع:** استلمنا طلبك
>
> السلام عليكم،
>
> وصلنا طلب بخصوص حسابك في سوق الجامعة: [نسخة من البيانات / تصحيح / حذف / اعتراض].
>
> لنتأكد أن الطلب منك، رد على هذه الرسالة من بريدك هذا بكلمة «أؤكد». لا نطلب منك كلمة المرور أبداً.
>
> بعد تأكيدك ننفذ الطلب قبل [التاريخ].
>
> إن لم تطلب شيئاً، فتجاهل هذه الرسالة ولن يتغير حسابك.
>
> إدارة سوق الجامعة

### ب. نفّذنا طلبك

> **الموضوع:** نفّذنا طلبك
>
> السلام عليكم،
>
> نفّذنا طلبك بتاريخ [التاريخ]: [أرفقنا نسخة من بياناتك / صحّحنا كذا / سجّلنا حذف حسابك، ويُحذف نهائياً بعد 30 يوماً].
>
> [للحذف فقط: تبقى بعض السجلات حتى تنتهي مدتها، وهي في القسمين 7 و8 من سياسة الخصوصية.]
>
> إن كان لديك سؤال، فرد على هذه الرسالة.
>
> إدارة سوق الجامعة

### ج. لم نستطع تنفيذ الطلب

> **الموضوع:** بخصوص طلبك
>
> السلام عليكم،
>
> راجعنا طلبك، ولم نستطع تنفيذ [الطلب / هذا الجزء منه: ...].
>
> السبب: [لم نتأكد أن الحساب لك / هذه البيانات تخص شخصاً آخر / نحتاجها في قضية مفتوحة / مدة الاحتفاظ بها في سياسة الخصوصية لم تنته].
>
> [إن نفّذت جزءاً: أما الباقي فنفّذناه، وهو ...]
>
> إن لم يرضك ردنا، فاكتب لنا السبب ونراجعه. وتستطيع أيضاً تقديم شكوى إلى سدايا من منصة حوكمة البيانات الوطنية dgp.sdaia.gov.sa خلال 90 يوماً.
>
> إدارة سوق الجامعة

### د. الرد على اعتراض

> **الموضوع:** نتيجة اعتراضك
>
> السلام عليكم،
>
> راجعنا اعتراضك على [إيقاف حسابك / حظر حسابك / إخفاء إعلانك] من جديد.
>
> [رفعنا القرار، وعاد حسابك أو محتواك كما كان. نعتذر عن الخطأ.]
>
> [أبقينا القرار. السبب: (السبب الذي وصلك في الموقع). تجد القاعدة في إرشادات المجتمع.] [ينتهي الإيقاف في (التاريخ).]
>
> إدارة سوق الجامعة
