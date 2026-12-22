module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  const secret = process.env.PAYSTACK_SECRET_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  const adminKey = process.env.SUPABASE_SECRET_KEY;

  if (
    !secret ||
    !supabaseUrl ||
    !anonKey ||
    !adminKey ||
    !secret.startsWith("sk_live_") ||
    process.env.VERCEL_ENV !== "production" ||
    process.env.LIVE_PAYMENTS_ENABLED !== "true"
  ) {
    return res.status(503).json({
      error: "Live payments are not enabled"
    });
  }

  const authorization = req.headers.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    return res.status(401).json({
      error: "Please sign in"
    });
  }

  try {
    const userResponse = await fetch(
      `${supabaseUrl}/auth/v1/user`,
      {
        headers: {
          apikey: anonKey,
          Authorization: authorization
        }
      }
    );

    const user = await userResponse.json();

    if (
      !userResponse.ok ||
      !user.id ||
      !user.email ||
      !user.email_confirmed_at
    ) {
      return res.status(401).json({
        error: "Verified account required"
      });
    }

    const adminHeaders = {
      apikey: adminKey,
      "Content-Type": "application/json"
    };

    // This RPC checks the authenticated person's paid OR complimentary access.
    // Never trust a client-supplied user ID or an unchecked row.
    const accessResponse = await fetch(
      `${supabaseUrl}/rest/v1/rpc/fwm_has_journal_access`,
      {
        method: "POST",
        headers: {
          apikey: anonKey,
          Authorization: authorization,
          "Content-Type": "application/json"
        },
        body: "{}"
      }
    );
    if (!accessResponse.ok) throw new Error("Access lookup failed");
    const access = await accessResponse.json();
    if (typeof access !== "boolean") throw new Error("Invalid access response");
    if (access) {
      return res.status(409).json({
        error: "You already have journal access",
        access_granted: true
      });
    }

    const { randomUUID } = require("node:crypto");
    const reference = `fwm-${randomUUID()}`;

    const attemptResponse = await fetch(
      `${supabaseUrl}/rest/v1/journal_payment_attempts`,
      {
        method: "POST",
        headers: {
          ...adminHeaders,
          Prefer: "return=minimal"
        },
        body: JSON.stringify({
          payment_reference: reference,
          user_id: user.id,
          amount: 29900,
          currency: "ZAR",
          mode: "live"
        })
      }
    );

    if (!attemptResponse.ok) {
      throw new Error("Unable to register payment");
    }

    const paymentResponse = await fetch(
      "https://api.paystack.co/transaction/initialize",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email: user.email,
          amount: 29900,
          currency: "ZAR",
          reference,
          callback_url:
            "https://www.foreverwithmejournal.com/checkout-test.html",
          metadata: {
            user_id: user.id,
            product: "Forever With Me",
            mode: "live"
          }
        })
      }
    );

    const payment = await paymentResponse.json();

    if (
      !paymentResponse.ok ||
      !payment.status ||
      !payment.data?.authorization_url ||
      payment.data.reference !== reference
    ) {
      throw new Error("Payment initialization failed");
    }

    const checkoutUrl = new URL(
      payment.data.authorization_url
    );

    if (
      checkoutUrl.protocol !== "https:" ||
      checkoutUrl.hostname !== "checkout.paystack.com"
    ) {
      throw new Error("Invalid checkout address");
    }

    return res.status(200).json({
      authorization_url: checkoutUrl.href,
      reference
    });

  } catch (error) {
    return res.status(500).json({
      error: "Unable to initialize payment"
    });
  }
};
