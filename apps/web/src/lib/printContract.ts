/** Opens the contract of a cheque-plan order as a plain page and prints it. False when the browser blocked the window. */
export function printContract(title: string, lines: string[]): boolean {
  const page = window.open('', '_blank', 'width=820,height=900');
  if (!page) return false;
  const { document: doc } = page;
  doc.documentElement.lang = 'fa';
  doc.documentElement.dir = 'rtl';
  doc.title = title;
  const style = doc.createElement('style');
  style.textContent = 'body{font:14px/2.1 Vazirmatn,Tahoma,sans-serif;margin:40px;color:#111}h1{font-size:18px}li{margin-bottom:8px}.sign{display:flex;justify-content:space-between;margin-top:70px}';
  doc.head.append(style);
  const heading = doc.createElement('h1');
  heading.textContent = title;
  const list = doc.createElement('ol');
  for (const line of lines) {
    const item = doc.createElement('li');
    item.textContent = line;
    list.append(item);
  }
  const sign = doc.createElement('div');
  sign.className = 'sign';
  for (const label of ['امضای خریدار', 'امضای تماس پی']) {
    const box = doc.createElement('span');
    box.textContent = label;
    sign.append(box);
  }
  doc.body.append(heading, list, sign);
  page.focus();
  page.print();
  return true;
}
