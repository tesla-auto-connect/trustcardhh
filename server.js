const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const DB_FILE = path.join(__dirname, 'db.json');

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Initialize local JSON database
if (!fs.existsSync(DB_FILE)) {
  fs.writeFileSync(DB_FILE, JSON.stringify({ users: [], reviews: [] }, null, 2));
}

const readDB = () => JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
const writeDB = (data) => fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));

const hashPassword = (pw) => crypto.createHash('sha256').update(pw).digest('hex');

const makeSlug = (name) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') +
  '-' +
  Math.floor(100 + Math.random() * 900);

// 1. Signup
app.post('/api/signup', (req, res) => {
  const { businessName, email, password } = req.body;
  if (!businessName || !email || !password) {
    return res.status(400).json({ error: 'All fields are required.' });
  }

  const db = readDB();
  if (db.users.find((u) => u.email === email.trim().toLowerCase())) {
    return res.status(400).json({ error: 'Email is already registered.' });
  }

  const newUser = {
    id: crypto.randomUUID(),
    businessName: businessName.trim(),
    email: email.trim().toLowerCase(),
    passwordHash: hashPassword(password),
    slug: makeSlug(businessName),
    isPro: false,
    createdAt: new Date().toISOString()
  };

  db.users.push(newUser);
  writeDB(db);

  res.json({
    user: {
      id: newUser.id,
      businessName: newUser.businessName,
      email: newUser.email,
      slug: newUser.slug,
      isPro: newUser.isPro
    }
  });
});

// 2. Login
app.post('/api/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password required.' });
  }

  const db = readDB();
  const user = db.users.find(
    (u) => u.email === email.trim().toLowerCase() && u.passwordHash === hashPassword(password)
  );

  if (!user) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  res.json({
    user: {
      id: user.id,
      businessName: user.businessName,
      email: user.email,
      slug: user.slug,
      isPro: user.isPro
    }
  });
});

// 3. Public Business Info
app.get('/api/business/:slug', (req, res) => {
  const db = readDB();
  const user = db.users.find((u) => u.slug === req.params.slug);
  if (!user) return res.status(404).json({ error: 'Business not found.' });
  res.json({ businessName: user.businessName, slug: user.slug });
});

// 4. Submit Customer Review (Public)
app.post('/api/reviews/:slug', (req, res) => {
  const { customerName, rating, comment } = req.body;
  if (!customerName || !rating || !comment) {
    return res.status(400).json({ error: 'Please complete all fields.' });
  }

  const db = readDB();
  const user = db.users.find((u) => u.slug === req.params.slug);
  if (!user) return res.status(404).json({ error: 'Business not found.' });

  const userReviews = db.reviews.filter((r) => r.slug === user.slug);
  if (!user.isPro && userReviews.length >= 10) {
    return res.status(403).json({ error: 'Free plan limit reached (10 reviews). Business must upgrade to Pro.' });
  }

  const newReview = {
    id: crypto.randomUUID(),
    slug: user.slug,
    customerName: customerName.trim(),
    rating: Math.min(5, Math.max(1, Number(rating))),
    comment: comment.trim(),
    approved: true,
    createdAt: new Date().toISOString()
  };

  db.reviews.unshift(newReview);
  writeDB(db);
  res.json({ success: true, review: newReview });
});

// 5. Dashboard Data
app.get('/api/dashboard/:slug', (req, res) => {
  const db = readDB();
  const user = db.users.find((u) => u.slug === req.params.slug);
  if (!user) return res.status(404).json({ error: 'Account not found.' });

  const reviews = db.reviews.filter((r) => r.slug === req.params.slug);
  res.json({
    user: { businessName: user.businessName, slug: user.slug, isPro: user.isPro },
    reviews
  });
});

// 6. Toggle Review Visibility
app.patch('/api/reviews/:id/toggle', (req, res) => {
  const db = readDB();
  const review = db.reviews.find((r) => r.id === req.params.id);
  if (!review) return res.status(404).json({ error: 'Review not found.' });

  review.approved = !review.approved;
  writeDB(db);
  res.json({ success: true, approved: review.approved });
});

// 7. Payment Webhook (Paystack / Lemon Squeezy Pro Unlock)
app.post('/api/webhook/upgrade', (req, res) => {
  const email = req.body?.data?.customer?.email || req.body?.meta?.custom_data?.email || req.body?.email;
  if (email) {
    const db = readDB();
    const user = db.users.find((u) => u.email === email.trim().toLowerCase());
    if (user) {
      user.isPro = true;
      writeDB(db);
    }
  }
  res.status(200).json({ received: true });
});

// 8. Public Approved Reviews Endpoint
app.get('/api/public-reviews/:slug', (req, res) => {
  const db = readDB();
  const user = db.users.find((u) => u.slug === req.params.slug);
  if (!user) return res.status(404).json({ reviews: [] });

  const reviews = db.reviews.filter((r) => r.slug === req.params.slug && r.approved);
  res.json({ isPro: user.isPro, reviews });
});

// 9. Embeddable 1-Line Website Widget
app.get('/widget.js', (req, res) => {
  res.type('application/javascript');
  res.send(`
    (async function () {
      const script = document.currentScript;
      const slug = script.getAttribute('data-slug');
      const container = document.getElementById('trustcard-wall');
      if (!slug || !container) return;

      const baseUrl = new URL(script.src).origin;
      try {
        const res = await fetch(baseUrl + '/api/public-reviews/' + slug);
        const data = await res.json();

        const escapeHTML = (str) =>
          str.replace(/[&<>'"]/g, (tag) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag]));

        container.innerHTML =
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;">' +
          data.reviews
            .map(
              (r) => \`
              <div style="border:1px solid #e2e8f0;border-radius:14px;padding:20px;background:#ffffff;box-shadow:0 2px 6px rgba(15,23,42,0.04);">
                <div style="color:#f59e0b;font-size:16px;letter-spacing:1px;margin-bottom:10px;">\${'★'.repeat(r.rating)}\${'☆'.repeat(5 - r.rating)}</div>
                <p style="color:#1e293b;font-size:14px;line-height:1.6;margin:0 0 14px 0;">"\${escapeHTML(r.comment)}"</p>
                <div style="font-weight:600;font-size:13px;color:#0f172a;">\${escapeHTML(r.customerName)} <span style="color:#10b981;font-weight:500;font-size:12px;">✓ Verified</span></div>
              </div>\`
            )
            .join('') +
          '</div>' +
          (!data.isPro
            ? \`<div style="text-align:right;margin-top:10px;font-family:sans-serif;font-size:12px;"><a href="\${baseUrl}" target="_blank" style="color:#64748b;text-decoration:none;">⚡ Verified by <strong>TrustCard</strong></a></div>\`
            : '');
      } catch (e) {
        console.error('TrustCard widget error:', e);
      }
    })();
  `);
});

// Clean Public Review Route
app.get('/r/:slug', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'review.html'));
});

app.listen(PORT, () => {
  console.log('TrustCardHQ running on http://localhost:' + PORT);
});
