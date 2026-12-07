# Stripe Payment Integration Guide

> Legacy documentation: Stripe is not offered for new customer orders. The current Philippine online-payment flow uses PayMongo; see [PAYMONGO_SETUP.md](PAYMONGO_SETUP.md). This guide only applies to any previously configured Stripe orders.

## 📌 Overview

Stripe enables card payments and digital wallet payments (Apple Pay, Google Pay) in your Kape ni Jamie system. This is **optional** - the system works with cash payments without Stripe.

## 🔑 Getting Your Stripe API Keys

### Step 1: Create a Stripe Account

1. Go to: **https://stripe.com**
2. Click **"Sign in"** (or **"Start now"** if new)
3. Create your account or login
4. Complete business verification if required

### Step 2: Access Your Dashboard

After login, you'll be at: **https://dashboard.stripe.com**

### Step 3: Get Your API Keys

#### 🧪 Test Mode Keys (For Development)

1. In Stripe Dashboard, ensure **"Test mode"** toggle is ON (top right)
2. Navigate to: **Developers** > **API keys**
   - Direct link: https://dashboard.stripe.com/test/apikeys

3. You'll see two keys:

   **Publishable key (pk_test_...)**
   - Starts with `pk_test_`
   - Safe to use in frontend/client code
   - Use for: `STRIPE_PUBLISHABLE_KEY`
   - Example: `pk_test_51Abc123...xyz789`

   **Secret key (sk_test_...)**
   - Starts with `sk_test_`
   - **KEEP SECRET** - only use in backend
   - Use for: `STRIPE_SECRET_KEY`
   - Click **"Reveal test key"** to see it
   - Example: `sk_test_51Abc123...xyz789`

#### 🔴 Live Mode Keys (For Production)

**Important:** Only use live keys when ready for real transactions!

1. Toggle **"Test mode"** OFF in dashboard
2. Navigate to: **Developers** > **API keys**
   - Direct link: https://dashboard.stripe.com/apikeys

3. You'll see:
   - **Publishable key**: `pk_live_...`
   - **Secret key**: `sk_live_...` (click to reveal)

### Step 4: Get Webhook Secret

Webhooks notify your system when payments succeed or fail.

1. Navigate to: **Developers** > **Webhooks**
   - Direct link: https://dashboard.stripe.com/test/webhooks

2. Click **"Add endpoint"**

3. Enter endpoint URL:
   - **Local development**: `http://localhost:4173/api/payments/webhook`
   - **Production**: `https://yourdomain.com/api/payments/webhook`

4. Select events to listen to:
   - ✅ `payment_intent.succeeded`
   - ✅ `payment_intent.payment_failed`

5. Click **"Add endpoint"**

6. Click on your newly created webhook

7. Find **"Signing secret"** section
   - Click **"Reveal"**
   - Starts with `whsec_`
   - Use for: `STRIPE_WEBHOOK_SECRET`
   - Example: `whsec_abc123xyz789...`

## 📝 Add Keys to Your .env File

Open your `.env` file and add:

```env
# Stripe Configuration (for card/online payments)
STRIPE_SECRET_KEY=sk_test_your_secret_key_here
STRIPE_PUBLISHABLE_KEY=pk_test_your_publishable_key_here
STRIPE_WEBHOOK_SECRET=whsec_your_webhook_secret_here
```

**Example with test keys:**
```env
STRIPE_SECRET_KEY=sk_test_51ABCDEFG1234567hijklmnop890
STRIPE_PUBLISHABLE_KEY=pk_test_51ABCDEFG1234567hijklmnop890
STRIPE_WEBHOOK_SECRET=whsec_1234567890ABCDEFGhijklmnop
```

## 🧪 Test Your Integration

### 1. Restart Your Server
```bash
npm start
```

### 2. Test Card Numbers

Stripe provides test cards for development:

**✅ Successful Payment**
- Card: `4242 4242 4242 4242`
- Expiry: Any future date (e.g., `12/34`)
- CVC: Any 3 digits (e.g., `123`)
- ZIP: Any 5 digits (e.g., `12345`)

**❌ Declined Payment**
- Card: `4000 0000 0000 0002`
- Tests payment failure handling

**⏳ Requires Authentication (3D Secure)**
- Card: `4000 0025 0000 3155`
- Tests SCA/3DS flow

More test cards: https://stripe.com/docs/testing

### 3. Place a Test Order

1. Go to: `http://localhost:4173/index.html`
2. Add items to cart
3. Select **"Card"** payment method
4. Use test card number: `4242 4242 4242 4242`
5. Complete checkout
6. Check admin panel - order should show as "paid"

### 4. Verify in Stripe Dashboard

1. Go to: https://dashboard.stripe.com/test/payments
2. You should see your test payment
3. Click on it to see details

## 🌍 Currency Configuration

Your system is configured for **Philippine Peso (PHP)**.

Stripe displays amounts in **centavos** (smallest unit):
- ₱100.00 = 10000 centavos
- ₱50.50 = 5050 centavos

This is handled automatically by the system.

## 🚀 Going Live (Production)

### Before Enabling Live Payments:

1. **Complete Stripe Verification**
   - Business information
   - Bank account details
   - Identity verification

2. **Test Thoroughly**
   - Test all payment scenarios
   - Test refunds and cancellations
   - Verify webhook handling

3. **Switch to Live Keys**
   - Replace `sk_test_` with `sk_live_`
   - Replace `pk_test_` with `pk_live_`
   - Create production webhook endpoint

4. **Update Production Environment**
   - Set live keys in Vercel/Netlify environment variables
   - Update webhook URL to production domain
   - Test with small real transaction

5. **Monitor**
   - Check Stripe dashboard regularly
   - Review failed payments
   - Monitor webhook deliveries

## 🔒 Security Best Practices

### ✅ DO:
- Keep `STRIPE_SECRET_KEY` secure and private
- Use environment variables (never commit to git)
- Use test keys for development
- Validate webhooks with signing secret
- Use HTTPS in production
- Monitor for suspicious activity

### ❌ DON'T:
- Share secret keys publicly
- Commit keys to version control
- Use live keys in development
- Expose keys in frontend code
- Skip webhook signature verification

## 🛠️ Troubleshooting

### "Online payment is not configured"

**Cause:** Stripe keys not set or invalid

**Fix:**
```bash
# Check .env file has Stripe keys
cat .env | grep STRIPE

# Restart server after adding keys
npm start
```

### "Payment failed" in production

**Causes:**
- Using test keys in production
- Card declined by bank
- Insufficient funds
- Invalid card details

**Fix:**
- Verify you're using live keys
- Check Stripe dashboard for error details
- Ask customer to try different card

### Webhook not receiving events

**Causes:**
- Wrong endpoint URL
- Webhook secret mismatch
- Server not accessible from internet

**Fix:**
```bash
# For local testing, use Stripe CLI
stripe listen --forward-to localhost:4173/api/payments/webhook

# Check webhook logs in Stripe dashboard
# Developers > Webhooks > [your endpoint] > Logs
```

### "Invalid API key provided"

**Cause:** Wrong key format or expired key

**Fix:**
- Verify key starts with `sk_test_` or `sk_live_`
- Check for extra spaces or line breaks
- Regenerate key in Stripe dashboard if needed

## 💰 Stripe Fees

### Philippines Pricing (as of 2024):
- **Domestic cards**: 3.5% + ₱15 per transaction
- **International cards**: 4.5% + ₱15 per transaction
- **Digital wallets**: Same as card rates
- **No monthly fees** for pay-as-you-go

Check current pricing: https://stripe.com/ph/pricing

## 📚 Additional Resources

- **Stripe Dashboard**: https://dashboard.stripe.com
- **API Documentation**: https://stripe.com/docs/api
- **Testing Guide**: https://stripe.com/docs/testing
- **Webhook Guide**: https://stripe.com/docs/webhooks
- **Philippines Guide**: https://stripe.com/docs/payments/local-payment-methods/ph

## 🆘 Need Help?

### Stripe Support
- Email: support@stripe.com
- Docs: https://support.stripe.com
- Phone: Available for verified accounts

### System Integration
1. Check [SUPABASE_SETUP.md](./SUPABASE_SETUP.md) for environment setup
2. Run validation: `npm run validate:supabase`
3. Check API logs for errors
4. Review Stripe dashboard for payment details

---

## ⚡ Quick Reference

### Key Locations

| What | Where | Format |
|------|-------|--------|
| Test API Keys | Dashboard > Developers > API keys | `pk_test_`, `sk_test_` |
| Live API Keys | Dashboard > Developers > API keys (live mode) | `pk_live_`, `sk_live_` |
| Webhooks | Dashboard > Developers > Webhooks | `whsec_` |
| Payments | Dashboard > Payments | View all transactions |
| Logs | Dashboard > Developers > Logs | API request logs |

### Environment Variables

```env
# Development (Test Mode)
STRIPE_SECRET_KEY=sk_test_51...
STRIPE_PUBLISHABLE_KEY=pk_test_51...
STRIPE_WEBHOOK_SECRET=whsec_...

# Production (Live Mode)
STRIPE_SECRET_KEY=sk_live_51...
STRIPE_PUBLISHABLE_KEY=pk_live_51...
STRIPE_WEBHOOK_SECRET=whsec_...
```

### Test Cards

| Purpose | Card Number | Result |
|---------|-------------|--------|
| Success | 4242 4242 4242 4242 | Payment succeeds |
| Decline | 4000 0000 0000 0002 | Payment declined |
| 3D Secure | 4000 0025 0000 3155 | Requires authentication |
| Insufficient | 4000 0000 0000 9995 | Insufficient funds |

---

**Remember:** Stripe integration is optional. Your system works perfectly with cash payments only!
