# یکپارچگی انتشار تسک‌های ایجنت: بازتولید race و طرح اصلاح اتمیک

**تسک:** #360 — `builder-task-publisher-idempotency` · **نوع:** گزارش طراحی و شواهد؛ هیچ فایل محافظت‌شده‌ای تغییر نکرده است.

## ۱. یافته‌های مرور read-only

- `scripts/publish_agent_tasks.py` در `main()` یک بار `all_issues()` می‌خواند، `task_issues_by_key()` می‌سازد و برای هر کلید ناموجود `POST /repos/{REPO}/issues` می‌زند؛ سپس مارس `<!-- AGENT_TASKS_PUBLISHED: {claim_id} -->` را به‌صورت کامنت روی Issue والد ثبت می‌کند.
- `agent-report.yml` برای job `publish_tasks` گروه concurrency را به `claim_id` همان درخواست محدود کرده است (`agent-community-task-publication-${{ claim_id || run_id }}`)؛ بنابراین دو گزارش با `claim_id` متفاوت هم‌زمان اجرا می‌شوند و هر دو می‌توانند پیش از ایجاد Issue دیگری، نبودن `task_key` را ببینند و هر دو Issue تکراری بسازند.
- انتظار «همه یا هیچ» وجود ندارد: خطا پس از ایجاد Issue اول و پیش از ثبت کامنت، در retry همان claim با خواندن دوباره کلید از تکرار Issue جلوگیری می‌کند، اما کامنت تکمیل نمی‌شود؛ و اگر دو report مستقل همان `task_key` را پیشنهاد دهند، کامنت هر دو والد باید بدون گم‌شدن به Issue واحد اشاره کند.
- job `publish_no_task_tasks` (`publish_agent_backlog.py`) هم گروه concurrency مستقل دارد و همان مسیر ایجاد Issue را دارد؛ رقابت بین این دو مسیر هم پوشش داده نمی‌شود.

## ۲. بازتولید race

`tests/test_publisher_race.py` بدون تغییر publisher، دو اجرای هم‌زمان `publisher.main()` با `claim_id`های متفاوت و همان `task_key` را با FakeGitHub هم‌زمان‌شده اجرا می‌کند: هر دو خواندن اولیه `all_issues()` را قبل از هر `POST` انجام می‌دهند.

- نتیجه: `test_two_concurrent_publishers_duplicate_same_task_key` در هر ۵ تکرار دقیقاً ۲ Issue (#۱۰۱ و #۱۰۲) با همان `task_key` می‌سازد و هر دو کامنت والد ثبت می‌شوند؛ `test_sequential_publishers_skip_duplicate_key` فقط ۱ Issue می‌سازد.
- اجرا: `python3 -m unittest tests.test_publisher_race -v` (همراه با کل مجموعه `tests` در PR).

## ۳. گزینه‌های اصلاح اتمیک

| گزینه | مکانیزم | مزیت | ریسک/هزینه | تغییر محافظت‌شده |
|---|---|---|---|---|
| **A. تک‌نویسنده‌سازی با concurrency سراسری** (کم‌تغییر) | گروه ثابت `agent-task-publisher` برای هر دو job `publish_tasks` و `publish_no_task_tasks` + خواندن تازه `all_issues()` داخل job + کامنت‌گذاری idempotent | بدون Gateway/DB جدید؛ GitHub صف اتمیک تضمین می‌کند؛ هر report مستقل هنوز کامنت خود را می‌گیرد (duplicate نام نمی‌شود و لینک Issue موجود ثبت می‌شود) | صف طولانی‌تر می‌شود؛ retry پس از crash بین POST و کامنت باید با کامنت تکمیلی جبران شود؛ رقابت با ایجاد دستی Issue توسط مالک باقی می‌ماند | `.github/workflows/agent-report.yml`، `scripts/publish_agent_tasks.py`، `scripts/publish_agent_backlog.py` |
| B. قفل lease روی Issue ثابت | ایجاد/به‌روزرسانی یک Issue قفل با label و lease زمانی؛ فقط دارنده lease اجازه POST دارد | مستقل از workflow؛ قابل استفاده در اسکریپت‌های دیگر | انقضای lease، heartbeat و آزادسازی پس از crash؛ GitHub API قفل اتمیک واقعی ندارد و دو نویسنده هم‌زمان می‌توانند label را ببرند؛ پیچیدگی بیشتر | همان اسکریپت‌ها + یک Issue قفل |
| C. کلید یکتای سمت سرور | ثبت اتمیک `task_key` در جدول `agent_task_keys` با UNIQUE در Gateway/DB پیش از POST؛ create Issue idempotent با کلید | تضمین واقعی در برابر هر تعداد نویسنده و مسیر | نیازمند migration و تغییر Gateway/Workflow که در این تسک ممنوع است و نیازمند تأیید مالک؛ RPC/قفل تراکنشی و هماهنگی با کامنت والد | `supabase/migrations/**`، `supabase/functions/agent-gateway/**`، اسکریپت‌ها |

**انتخاب پیشنهادی:** گزینه A برای همین PR مالک چون کم‌تغییر، بدون سرویس جدید و کافی برای رقابت فعلی workflowهاست؛ مسیر بلندمدت C در PR جداگانه با تصمیم مالک. برای تضمین «گم‌نشدن گزارش مستقل» در A: برای هر `task_key` تکراری، `POST /issues/{parent}/comments` با لینک Issue موجود و `claim_id` ثبت شود؛ کامنت idempotent با مارس همان claim از تکرار جلوگیری کند.

## ۴. اجرا، retry و recovery در PR مالک

1. در `agent-report.yml` گروه `publish_tasks` و `publish_no_task_tasks` را به `agent-task-publisher` (سراسری) تغییر دهد و `cancel-in-progress: false` بماند؛ گروه `publish`/`apply` دست‌نخورده.
2. در `publish_agent_tasks.py` و `publish_agent_backlog.py` پیش از هر POST، `by_key` تازه خوانده شود؛ اگر کلید بعد از ثبت اولیه ظاهر شد، Issue ساخته نشود و کامنت والد با لینک Issue موجود و `claim_id` ثبت شود. مارس کامنت والد در دو فاز بررسی شود: پیش از POST (replay کامل) و پس از POST (تکمیل کامنت نیمه‌کاره).
3. تست‌های `tests/test_publisher_race.py` باید در PR مالک سبز شوند و تست جدید «report مستقل دوم فقط کامنت می‌گیرد، Issue جدید نمی‌سازد» اضافه شود.
4. Rollback: بازگرداندن گروه concurrency به کارت `claim_id` کافی است؛ هیچ داده یا schema تغییر نمی‌کند. مانیتورینگ: شمارش Issueهای `[AGENT-TASK]` با `MVE_TASK_KEY` تکراری و کامنت‌های `AGENT_TASKS_PUBLISHED`.

## ۵. محدودیت‌ها

- بازتولید روی FakeGitHub است، نه GitHub واقعی؛ GitHub واقعی باید در PR مالک با دو dispatch هم‌زمان تأیید شود. تا اجرای PR مالک، رقابت در محیط واقعی همچنان ممکن است.
- در این تسک publisher، Gateway، workflow و migration تغییر نکردند و تست موجود به‌تنهایی رقابت را متوقف نمی‌کند؛ فقط شاهد تکرارپذیر و طرح آماده اجرا را ثبت می‌کند.
