const fs = require("fs");
const path = require("path");
const express = require("express");
const cors = require("cors");
const mysql = require("mysql2");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { SQSClient, SendMessageCommand } = require("@aws-sdk/client-sqs");

require("dotenv").config();

const sqs = new SQSClient({
    region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "ap-south-1"
});


const app = express();

app.use(cors());
app.use(express.json());

// MySQL connection
const db = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,

    ssl: process.env.DB_SSL === "true"
        ? {
            ca: fs.readFileSync(path.join(__dirname, "certs", "global-bundle.pem"))
        }
        : undefined,

    waitForConnections: true,
    connectionLimit: 10
});

// Check database connection
db.getConnection((err, connection) => {
    if (err) {
        console.error("MySQL connection failed:", err.message);
        return;
    }

    console.log("MySQL Database Connected Successfully!");
    connection.release();
});

// Home route
app.get("/", (req, res) => {
    res.send("Welcome to TechCart E-Commerce API");
});

// Health route
app.get("/health", (req, res) => {
    res.json({
        status: "OK",
        message: "TechCart backend is running"
    });
});

// Get products
app.get("/api/products", async (req, res) => {
    try {
        const [rows] = await db.promise().query(
            "SELECT * FROM products"
        );

        res.json(rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Unable to fetch products"
        });
    }
});

// Customer registration
app.post("/api/register", async (req, res) => {
    try {
        const { name, email, password } = req.body;

        if (!name || !email || !password || password.length < 8) {
            return res.status(400).json({
                message: "Enter name, email and a password of at least 8 characters"
            });
        }

        const [existingUsers] = await db.promise().query(
            "SELECT id FROM users WHERE email = ?",
            [email]
        );

        if (existingUsers.length > 0) {
            return res.status(409).json({
                message: "Email is already registered"
            });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        await db.promise().query(
            "INSERT INTO users (name, email, password) VALUES (?, ?, ?)",
            [name, email, hashedPassword]
        );

        res.status(201).json({
            message: "Registration successful"
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Registration failed"
        });
    }
});

// Customer login
app.post("/api/login", async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                message: "Email and password are required"
            });
        }

        const [users] = await db.promise().query(
            "SELECT * FROM users WHERE email = ?",
            [email]
        );

        if (users.length === 0) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        const user = users[0];

        const passwordMatch = await bcrypt.compare(
            password,
            user.password
        );

        if (!passwordMatch) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        const token = jwt.sign(
    {
        id: user.id,
        email: user.email,
        role: user.role || "customer"
    },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
);

        res.json({
            message: "Login successful",
            token: token,
            user: {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role || "customer"
}
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Login failed"
        });
    }
});
// Place a customer order
// JWT authentication middleware
function authenticateToken(req, res, next) {
    const authHeader = req.headers["authorization"];
    const token = authHeader && authHeader.split(" ")[1];

    if (!token) {
        return res.status(401).json({
            message: "Access denied. Please login."
        });
    }

    jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
        if (err) {
            return res.status(403).json({
                message: "Invalid or expired token"
            });
        }

        req.user = user;
        next();
    });
}

// Admin authorization middleware
function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== "admin") {
        return res.status(403).json({
            message: "Access denied. Admin privileges required."
        });
    }

    next();
}

// Place a customer order
app.post("/api/orders", authenticateToken, async (req, res) => {
    const { items } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({
            message: "Your cart is empty"
        });
    }

    const connection = await db.promise().getConnection();

    try {
        await connection.beginTransaction();

        let totalAmount = 0;
        const orderItems = [];
        const combinedItems = new Map();

        for (const item of items) {
            const productId = Number(item.product_id);
            const quantity = Number(item.quantity);

            if (!Number.isInteger(productId) || productId < 1) {
                throw new Error("Invalid product ID");
            }

            if (!Number.isInteger(quantity) || quantity < 1) {
                throw new Error("Invalid product quantity");
            }

            combinedItems.set(
                productId,
                (combinedItems.get(productId) || 0) + quantity
            );
        }

        for (const [productId, quantity] of combinedItems) {
            const [products] = await connection.query(
                "SELECT id, price, stock FROM products WHERE id = ? FOR UPDATE",
                [productId]
            );

            if (products.length === 0) {
                throw new Error("Product not found");
            }

            const product = products[0];

            if (product.stock < quantity) {
                throw new Error("Insufficient product stock");
            }

            const price = Number(product.price);
            totalAmount += price * quantity;

            orderItems.push({
                product_id: product.id,
                quantity,
                price
            });
        }

        const [orderResult] = await connection.query(
            "INSERT INTO orders (user_id, total_amount, status) VALUES (?, ?, ?)",
            [req.user.id, totalAmount, "Pending"]
        );

        const orderId = orderResult.insertId;

        for (const item of orderItems) {
            await connection.query(
                "INSERT INTO order_items (order_id, product_id, quantity, price) VALUES (?, ?, ?, ?)",
                [orderId, item.product_id, item.quantity, item.price]
            );

            await connection.query(
                "UPDATE products SET stock = stock - ? WHERE id = ?",
                [item.quantity, item.product_id]
            );
        }

        await connection.commit();

        // Send an order event to SQS after the database transaction succeeds.
        // Queue failures must not turn a successful purchase into a failed response.
        try {
            if (!process.env.SQS_ORDER_QUEUE_URL) {
                throw new Error("SQS_ORDER_QUEUE_URL is not configured");
            }

            const orderEvent = {
                event_type: "ORDER_PLACED",
                event_version: 1,
                occurred_at: new Date().toISOString(),
                order: {
                    order_id: orderId,
                    user_id: req.user.id,
                    customer_email: req.user.email,
                    total_amount: totalAmount,
                    currency: "INR",
                    items: orderItems
                }
            };

            await sqs.send(new SendMessageCommand({
                QueueUrl: process.env.SQS_ORDER_QUEUE_URL,
                MessageBody: JSON.stringify(orderEvent)
            }));

            console.log(`Order ${orderId} sent to SQS successfully.`);
        } catch (sqsError) {
            console.error(
                `SQS notification failed for order ${orderId}:`,
                sqsError.message
            );
        }


        res.status(201).json({
            message: "Order placed successfully",
            order_id: orderId,
            total_amount: totalAmount
        });

    } catch (error) {
        await connection.rollback();

        console.error("Order error:", error.message);

        const clientErrors = [
            "Invalid product ID",
            "Invalid product quantity",
            "Product not found",
            "Insufficient product stock"
        ];

        const statusCode = clientErrors.includes(error.message) ? 400 : 500;

        res.status(statusCode).json({
            message: statusCode === 500
                ? "Unable to place order due to a server error."
                : error.message
        });

    } finally {
        connection.release();
    }
});

// Get logged-in customer's orders
app.get("/api/orders", authenticateToken, async (req, res) => {
    try {
        const [orders] = await db.promise().query(
            `SELECT id, total_amount, status, created_at
             FROM orders
             WHERE user_id = ?
             ORDER BY created_at DESC`,
            [req.user.id]
        );

        res.json(orders);

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Unable to retrieve orders"
        });
    }
});
const PORT = process.env.PORT || 5000;

// Admin: Get all customer orders
app.get(
    "/api/admin/orders",
    authenticateToken,
    requireAdmin,
    async (req, res) => {
        try {
            const [orders] = await db.promise().query(`
                SELECT
                    o.id AS order_id,
                    o.user_id,
                    u.name AS customer_name,
                    u.email AS customer_email,
                    o.total_amount,
                    o.status,
                    o.created_at
                FROM orders o
                JOIN users u ON o.user_id = u.id
                ORDER BY o.created_at DESC
            `);

            for (const order of orders) {
                const [items] = await db.promise().query(
                    `
                    SELECT
                        p.name AS product_name,
                        oi.quantity,
                        oi.price
                    FROM order_items oi
                    JOIN products p ON oi.product_id = p.id
                    WHERE oi.order_id = ?
                    `,
                    [order.order_id]
                );

                order.items = items;
            }

            res.json({
                message: "Orders retrieved successfully",
                total_orders: orders.length,
                orders: orders
            });

        } catch (error) {
            console.error("Admin orders error:", error);

            res.status(500).json({
                message: "Unable to retrieve customer orders"
            });
        }
    }
);
app.listen(PORT, () => {
    console.log(`TechCart API running on port ${PORT}`);
});

