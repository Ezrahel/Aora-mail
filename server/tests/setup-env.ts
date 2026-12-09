// Deterministic, offline test environment. Never point tests at real services.
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.REDIS_URL = '';
process.env.MAILCOW_HOST = 'mail.joinaoramail.com';
process.env.MAILCOW_API_URL = 'https://mail.joinaoramail.com/api/v1';
process.env.MAIL_SERVER_IPV4 = '15.235.63.181';
process.env.RESERVED_DOMAINS = 'joinaoramail.com';
process.env.BACHS_WEBHOOK_SECRET = 'whsec_test_secret';
// Integration tests opt in explicitly with MAILCOW_INTEGRATION=1; keep the
// real key out of unit tests even if the developer's shell exports one.
if (process.env.MAILCOW_INTEGRATION !== '1') process.env.MAILCOW_API_KEY = '';
