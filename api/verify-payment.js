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

  const reference = req.body?.reference;

  if (
    typeof reference !== "string" ||
    !/^[A-Za-z0-9.=-]{1,100}$/.test(reference)
  ) {
    return res.status(400).json({
      error: "Invalid payment reference"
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

    const attemptQuery = new URLSearchParams({
      payment_reference: `eq.${reference}`,
      user_id: `eq.${user.id}`,
      mode: "eq.live",
      amount: "eq.29900",
      currency: "eq.ZAR"
    });

    const attemptResponse = await fetch(
      `${supabaseUrl}/rest/v1/journal_payment_attempts?${attemptQuery}`,
      { headers: adminHeaders }
    );

    if (!attemptResponse.ok) {
      throw new Error("Payment lookup failed");
    }

    const attempts = await attemptResponse.json();

    if (attempts.length !== 1) {
      return res.status(403).json({
        error: "Payment does not belong to this account"
      });
    }

    const paymentResponse = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: {
          Authorization: `Bearer ${secret}`
        }
      }
    );

    const payment = await paymentResponse.json();
    const data = payment.data;

    if (
      !paymentResponse.ok ||
      !payment.status ||
      !data ||
      data.status !== "success" ||
      data.domain !== "live" ||
      data.reference !== reference ||
      data.amount !== 29900 ||
      data.currency !== "ZAR" ||
      data.customer?.email?.toLowerCase() !==
        user.email.toLowerCase()
    ) {
      return res.status(403).json({
        verified: false,
        error: "Payment verification failed"
      });
    }

    const accessResponse = await fetch(
      `${supabaseUrl}/rest/v1/journal_access?on_conflict=user_id`,
      {
        method: "POST",
        headers: {
          ...adminHeaders,
          Prefer: "resolution=ignore-duplicates,return=minimal"
        },
        body: JSON.stringify({
          user_id: user.id,
          payment_reference: reference,
          amount: 29900,
          currency: "ZAR"
        })
      }
    );

    if (!accessResponse.ok) {
      throw new Error("Unable to save journal access");
    }

    const accessQuery = new URLSearchParams({
      user_id: `eq.${user.id}`,
      select: "user_id,payment_reference,amount,currency"
    });

    const checkResponse = await fetch(
      `${supabaseUrl}/rest/v1/journal_access?${accessQuery}`,
      { headers: adminHeaders }
    );

    if (!checkResponse.ok) {
      throw new Error("Access confirmation failed");
    }

    const access = await checkResponse.json();

    if (
      access.length !== 1 ||
      access[0].amount !== 29900 ||
      access[0].currency !== "ZAR"
    ) {
      throw new Error("Journal access not confirmed");
    }

    return res.status(200).json({
      verified: true,
      mode: "live",
      reference,
      amount: 29900,
      currency: "ZAR",
      access_granted: true
    });

  } catch (error) {
    return res.status(500).json({
      error: "Unable to complete payment verification"
    });
  }
};
