import assert from 'node:assert/strict';
import test from 'node:test';
import { withWebOtpLine } from '../src/services/sms.js';

test('login-code texts end with the WebOTP line exactly once', () => {
  const text = withWebOtpLine('کد تایید شما در تماس مارکت: 12345', '12345');
  const lines = text.split('\n');
  assert.match(lines.at(-1)!, /^@[\w.-]+ #12345$/);
  assert.equal(withWebOtpLine(text, '12345'), text, 'not added twice');
});
