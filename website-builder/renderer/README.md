# Schema محتوا و Registry قالب/اجزا

`content_schema.py` طبق `docs/website-builder-template-specification.md`: اعتبارسنجی schema نسخه‌دار ۱، `content` مستقل از `presentation`، registry مجاز قالب/اجزا، رد HTML خام/کلید و option ناشناخته با `SchemaError`، fallback سند قدیمی، `apply_template` با حفظ `content` و `registry_info()`.
