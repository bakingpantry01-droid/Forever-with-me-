module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  const secret = process.env.PAYSTACK_SECRET_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY;

  if (!secret || !secret.startsWith("sk_test_") ||
      !supabaseUrl || !supabaseKey ||
      process.env.VERCEL_ENV !== "preview") {
    return res.status(503).json({
      error: "Test payments unavailable"
    });
  }

  const authorization = req.headers.authorization;

  if (!authorization ||
      !authorization.startsWith("Bearer ")) {
    return res.status(401).json({
      error: "Please log in first"
    });
  }

  try {
    const authResponse = await fetch(
      `${supabaseUrl}/auth/v1/user`,
      {
        headers: {
          apikey: supabaseKey,
          Authorization: authorization
        }
      }
    );

    if (!authResponse.ok) {
      return res.status(401).json({
        error: "Invalid login session"
      });
    }

    const user = await authResponse.json();

    if (!user.id || !user.email ||
        !user.email_confirmed_at) {
      return res.status(403).json({
        error: "Please verify your email"
      });
    }

    const response = await fetch(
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
          metadata: {
            user_id: user.id,
            product: "Forever With Me",
            mode: "test"
          }
        })
      }
    );

    const payment = await response.json();

    if (!response.ok || !payment.status ||
        !payment.data?.authorization_url) {
      return res.status(502).json({
        error: "Unable to start test payment"
      });
    }

    return res.status(200).json({
      authorization_url:
        payment.data.authorization_url,
      reference: payment.data.reference
    });

  } catch {
    return res.status(500).json({
      error: "Payment service unavailable"
    });
  }
};
