// Spends widget for the Scriptable app. Set these two values, then add a small Scriptable widget that runs this script.
const URL_BASE = 'https://spend-tracker.connectoaditya.workers.dev';
const KEY = 'PASTE-KEY-HERE';

const inr = (n) => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
const MUTED = new Color('#B8C0CC');

function progressBar(fraction, over) {
  const w = 130, h = 8;
  const ctx = new DrawContext();
  ctx.size = new Size(w, h);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const draw = (width, color) => {
    const path = new Path();
    path.addRoundedRect(new Rect(0, 0, width, h), h / 2, h / 2);
    ctx.addPath(path);
    ctx.setFillColor(color);
    ctx.fillPath();
  };
  draw(w, new Color('#3A4250'));
  if (fraction > 0) draw(Math.max(h, w * Math.min(1, fraction)), new Color(over ? '#F0A35E' : '#6FA3FF'));
  return ctx.getImage();
}

function line(widget, text, size, color, bold) {
  const t = widget.addText(text);
  t.font = bold ? Font.boldSystemFont(size) : Font.mediumSystemFont(size);
  t.textColor = color;
  t.minimumScaleFactor = 0.6;
  t.lineLimit = 1;
  return t;
}

async function build() {
  const widget = new ListWidget();
  widget.backgroundColor = new Color('#14181F');
  widget.url = URL_BASE;
  widget.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  let s;
  try {
    const req = new Request(URL_BASE + '/api/summary');
    req.headers = { Authorization: 'Bearer ' + KEY };
    req.timeoutInterval = 15;
    s = await req.loadJSON();
    if (typeof s.spent !== 'number') throw new Error(s.error || 'Bad reply');
  } catch (e) {
    line(widget, 'Spends', 12, MUTED);
    widget.addSpacer(4);
    line(widget, "Can't reach server", 14, Color.white(), true);
    return widget;
  }

  const month = new Date(s.month + '-01T00:00:00Z').toLocaleString('en-IN', { month: 'long', timeZone: 'UTC' });
  const over = s.remaining !== null && s.remaining < 0;

  if (s.budget === null) {
    line(widget, `${month} · spent`, 12, MUTED);
    widget.addSpacer(2);
    line(widget, inr(s.spent), 30, Color.white(), true);
    widget.addSpacer();
    line(widget, 'No budget set', 12, MUTED);
  } else {
    line(widget, `${month} · ${over ? 'over by' : 'left'}`, 12, MUTED);
    widget.addSpacer(2);
    line(widget, inr(Math.abs(s.remaining)), 30, over ? new Color('#F0A35E') : Color.white(), true);
    widget.addSpacer();
    widget.addImage(progressBar(s.budget ? s.spent / s.budget : 1, over));
    widget.addSpacer(6);
    line(widget, `${inr(s.spent)} of ${inr(s.budget)}`, 12, MUTED);
  }
  line(widget, `Today ${inr(s.today)}`, 12, MUTED);
  return widget;
}

const widget = await build();
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentSmall();
Script.complete();
