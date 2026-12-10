/* TechCart frontend
   Preserves the existing backend endpoints and JWT Bearer-token structure.
*/
const API_URL = "/api";

let products = [];
let cart = [];
let authToken = localStorage.getItem("techcartToken");
let currentUser = null;
let toastTimer;

const $ = (id) => document.getElementById(id);
const currency = (value) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });

function showToast(message, type = "success") {
  const toast = $("toast");
  toast.textContent = message;
  toast.className = `toast show${type === "error" ? " error" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3000);
}

function setAccountMessage(message = "", type = "") {
  const el = $("account-message");
  el.textContent = message;
  el.className = `inline-message${type ? ` ${type}` : ""}`;
}

function setButtonLoading(button, loading, loadingText = "Please wait...") {
  if (!button) return;
  if (loading) {
    button.dataset.originalText = button.innerHTML;
    button.disabled = true;
    button.textContent = loadingText;
  } else {
    button.disabled = false;
    if (button.dataset.originalText) button.innerHTML = button.dataset.originalText;
  }
}

async function apiRequest(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  if (options.auth && authToken) headers.Authorization = `Bearer ${authToken}`;
  const response = await fetch(`${API_URL}${path}`, { ...options, headers });
  let data;
  const raw = await response.text();
  try { data = raw ? JSON.parse(raw) : {}; }
  catch { data = { message: raw || "Unexpected server response." }; }
  if (!response.ok) {
    const error = new Error(data.message || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return data;
}

function getProductEmoji(name = "") {
  const key = String(name).toLowerCase();
  if (key.includes("laptop")) return "💻";
  if (key.includes("smartphone") || key.includes("smartphone")) return "📱";
  if (key.includes("headphone") || key.includes("headphone")) return "🎧";
  if (key.includes("watch")) return "⌚";
  if (key.includes("keyboard")) return "⌨️";
  if (key.includes("mouse")) return "🖱️";
  return "🛍️";
}

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

async function loadProducts() {
  const list = $("product-list");
  list.innerHTML = '<div class="loading-state">Loading products...</div>';
  try {
    const result = await apiRequest("/products");
    if (!Array.isArray(result)) throw new Error("The products API did not return a product list.");
    products = result;
    displayProducts();
  } catch (error) {
    console.error("Load products:", error);
    list.innerHTML = `<div class="empty-products">${escapeHTML(error.message)}<br><small>Check that your backend is running at ${escapeHTML(API_URL)}.</small></div>`;
  }
}

function displayProducts() {
  const list = $("product-list");
  const search = ($("product-search")?.value || "").trim().toLowerCase();
  const sort = $("product-sort")?.value || "featured";
  let visible = products.filter(product =>
    `${product.name || ""} ${product.description || ""}`.toLowerCase().includes(search)
  );
  if (sort === "price-low") visible.sort((a, b) => Number(a.price) - Number(b.price));
  if (sort === "price-high") visible.sort((a, b) => Number(b.price) - Number(a.price));
  if (sort === "name") visible.sort((a, b) => String(a.name).localeCompare(String(b.name)));

  if (!visible.length) {
    list.innerHTML = '<div class="empty-products">No products found. Try another search.</div>';
    return;
  }

  list.innerHTML = visible.map(product => {
    const id = Number(product.id);
    const stock = Math.max(0, Number(product.stock) || 0);
    const safeName = escapeHTML(product.name || "Product");
    const description = escapeHTML(product.description || "Explore this product from our collection.");
    const imageUrl = typeof product.image_url === "string" &&
      /^\/images\/[a-zA-Z0-9._-]+$/.test(product.image_url)
        ? product.image_url
        : "";
    const inCart = cart.find(item => item.product_id === id)?.quantity || 0;
    const available = Math.max(0, stock - inCart);
    return `
      <article class="product-card">
        <div class="product-visual">
          <span class="product-label">${stock > 0 ? "TECHCART PICK" : "OUT OF STOCK"}</span>
          ${imageUrl ? `<img class="product-image" src="${escapeHTML(imageUrl)}" alt="${safeName}" loading="lazy" onerror="this.hidden=true;this.nextElementSibling.hidden=false">` : ""}
          <span class="product-image-fallback" ${imageUrl ? "hidden" : ""}>Image unavailable</span>
        </div>
        <div class="product-details">
          <h3>${safeName}</h3>
          <p class="product-description">${description}</p>
          <div class="product-meta">
            <strong class="product-price">₹${currency(product.price)}</strong>
            <span class="stock-label ${available < 1 ? "out" : ""}">${available > 0 ? `${available} available` : "Out of stock"}</span>
          </div>
          <button class="add-button" type="button" data-add-product="${id}" ${available < 1 ? "disabled" : ""}>
            ${available < 1 ? "Unavailable" : "Add to Cart　+"}
          </button>
        </div>
      </article>`;
  }).join("");
}

function addToCart(productId) {
  const product = products.find(item => Number(item.id) === Number(productId));
  if (!product) return;
  const existing = cart.find(item => item.product_id === Number(productId));
  const currentQty = existing?.quantity || 0;
  if (currentQty >= Number(product.stock)) {
    showToast("Maximum available stock reached.", "error");
    return;
  }
  if (existing) existing.quantity += 1;
  else cart.push({ product_id: Number(productId), quantity: 1, product });
  saveCart();
  displayCart();
  displayProducts();
  showToast(`${product.name} added to your cart.`);
}

function changeCartQuantity(productId, delta) {
  const item = cart.find(entry => entry.product_id === Number(productId));
  if (!item) return;
  const stock = Number(item.product.stock) || 0;
  const next = item.quantity + delta;
  if (next < 1) {
    removeFromCart(productId);
    return;
  }
  if (next > stock) {
    showToast("Maximum available stock reached.", "error");
    return;
  }
  item.quantity = next;
  saveCart();
  displayCart();
  displayProducts();
}

function removeFromCart(productId) {
  cart = cart.filter(item => item.product_id !== Number(productId));
  saveCart();
  displayCart();
  displayProducts();
  showToast("Item removed from cart.");
}

function saveCart() {
  try {
    localStorage.setItem("techcartCart", JSON.stringify(cart.map(({ product_id, quantity }) => ({ product_id, quantity }))));
  } catch (error) {
    console.warn("Cart could not be saved:", error);
  }
}

function restoreCart() {
  try {
    const saved = JSON.parse(localStorage.getItem("techcartCart") || "[]");
    if (!Array.isArray(saved)) return;
    cart = saved.map(savedItem => {
      const product = products.find(p => Number(p.id) === Number(savedItem.product_id));
      if (!product) return null;
      const quantity = Math.min(Math.max(1, Number(savedItem.quantity) || 1), Number(product.stock) || 0);
      return quantity > 0 ? { product_id: Number(product.id), quantity, product } : null;
    }).filter(Boolean);
    saveCart();
  } catch {
    cart = [];
    localStorage.removeItem("techcartCart");
  }
}

function displayCart() {
  const container = $("cart-items");
  const count = cart.reduce((sum, item) => sum + item.quantity, 0);
  $("cart-count").textContent = count;

  if (!cart.length) {
    container.innerHTML = `<div class="empty-cart"><span>🛍️</span><strong>Your cart is empty</strong><small>Explore our collection and add something you love.</small><a href="#products" class="text-link">Continue shopping →</a></div>`;
  } else {
    container.innerHTML = cart.map(item => `
      <div class="cart-item">
        <div><div class="cart-product-name">${escapeHTML(item.product.name)}</div>
        <div class="cart-product-price">₹${currency(item.product.price)} each</div></div>
        <div class="quantity-control" aria-label="Quantity controls">
          <button type="button" data-quantity="${item.product_id}" data-delta="-1" aria-label="Decrease quantity">−</button>
          <span>${item.quantity}</span>
          <button type="button" data-quantity="${item.product_id}" data-delta="1" aria-label="Increase quantity">+</button>
        </div>
        <button type="button" class="remove-button" data-remove-product="${item.product_id}">Remove</button>
      </div>`).join("");
  }

  const total = cart.reduce((sum, item) => sum + Number(item.product.price) * item.quantity, 0);
  $("cart-subtotal").textContent = currency(total);
  $("cart-total").textContent = currency(total);
}

async function registerCustomer(event) {
  event.preventDefault();
  const name = $("register-name").value.trim();
  const email = $("register-email").value.trim();
  const password = $("register-password").value;
  if (name.length < 2 || !email || password.length < 6) {
    setAccountMessage("Enter a valid name, email and password (at least 6 characters).", "error");
    return;
  }
  const button = event.submitter;
  setButtonLoading(button, true);
  try {
    const result = await apiRequest("/register", {
      method: "POST",
      body: JSON.stringify({ name, email, password })
    });
    setAccountMessage(result.message || "Account created. You can now sign in.", "success");
    $("register-form").reset();
    showToast(result.message || "Registration successful.");
  } catch (error) {
    setAccountMessage(error.message || "Registration failed.", "error");
  } finally {
    setButtonLoading(button, false);
  }
}

async function loginCustomer(event) {
  event.preventDefault();
  const email = $("login-email").value.trim();
  const password = $("login-password").value;
  const button = event.submitter;
  setButtonLoading(button, true);
  try {
    const result = await apiRequest("/login", {
      method: "POST",
      body: JSON.stringify({ email, password })
    });
    if (!result.token) throw new Error("Login response did not include an authentication token.");
    authToken = result.token;
    localStorage.setItem("techcartToken", authToken);
    currentUser = result.user || null;
    localStorage.setItem("techcartUser", JSON.stringify(currentUser));
    updateCustomerStatus(currentUser?.name || email);
    updateAdminAccess(currentUser);
    if (currentUser?.role === "admin") loadAdminDashboard(false);
    setAccountMessage("You are now signed in.", "success");
    $("login-form").reset();
    showToast("Login successful.");
  } catch (error) {
    setAccountMessage(error.message || "Login failed.", "error");
  } finally {
    setButtonLoading(button, false);
  }
}

function updateCustomerStatus(name) {
  const status = $("customer-status");
  if (authToken) {
    status.textContent = name ? `Logged in as ${name}` : "Logged in";
    status.classList.add("logged-in");
  } else {
    status.textContent = "Not logged in";
    status.classList.remove("logged-in");
  }
}

function logoutCustomer() {
  localStorage.removeItem("techcartToken");
  localStorage.removeItem("techcartUser");
  authToken = null;
  currentUser = null;
  updateCustomerStatus();
  updateAdminAccess(null);
  setAccountMessage("You have been logged out.", "success");
  showToast("Logged out successfully.");
}

async function placeOrder() {
  if (!authToken) {
    showToast("Please login before placing an order.", "error");
    $("account").scrollIntoView({ behavior: "smooth" });
    return;
  }
  if (!cart.length) {
    showToast("Your cart is empty.", "error");
    return;
  }
  const button = $("place-order-button");
  setButtonLoading(button, true, "Placing order...");
  const items = cart.map(item => ({ product_id: item.product_id, quantity: item.quantity }));
  try {
    const result = await apiRequest("/orders", {
      method: "POST",
      auth: true,
      body: JSON.stringify({ items })
    });
    showToast(`Order placed successfully! Order ID: ${result.order_id}`);
    cart = [];
    saveCart();
    displayCart();
    await loadProducts();
    await loadOrderHistory(false);
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      logoutCustomer();
      showToast("Your session expired. Please sign in again.", "error");
    } else {
      showToast(error.message || "Unable to place order.", "error");
    }
  } finally {
    setButtonLoading(button, false);
  }
}

async function loadOrderHistory(scroll = true) {
  if (!authToken) {
    showToast("Please login first.", "error");
    $("account").scrollIntoView({ behavior: "smooth" });
    return;
  }
  const section = $("orders");
  const container = $("order-history");
  section.classList.remove("hidden");
  container.innerHTML = '<div class="loading-state">Loading your orders...</div>';
  if (scroll) section.scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    const result = await apiRequest("/orders", { headers: {}, auth: true });
    if (!Array.isArray(result) || result.length === 0) {
      container.innerHTML = '<div class="empty-products">No orders found yet. Your placed orders will appear here.</div>';
      return;
    }
    container.innerHTML = result.map(order => `
      <article class="order-card">
        <div><strong>Order #${escapeHTML(order.id)}</strong>
        <p>Total: ₹${currency(order.total_amount)}</p></div>
        <span class="order-status">${escapeHTML(order.status || "Processing")}</span>
      </article>`).join("");
  } catch (error) {
    container.innerHTML = `<div class="empty-products">${escapeHTML(error.message || "Unable to retrieve order history.")}</div>`;
  }
}


function updateAdminAccess(user) {
  const isAdmin = user?.role === "admin";
  $("admin-dashboard-link").hidden = !isAdmin;
  $("admin-dashboard").classList.toggle("hidden", !isAdmin);
}

async function loadAdminDashboard(showLoading = true) {
  const message = $("admin-dashboard-message");
  const container = $("admin-orders-list");
  const button = $("admin-refresh-button");

  if (!authToken || currentUser?.role !== "admin") {
    message.textContent = "Please sign in with an administrator account.";
    container.innerHTML = "<p>Administrator access is required.</p>";
    return;
  }

  if (showLoading) setButtonLoading(button, true, "Refreshing...");
  message.textContent = "Loading dashboard...";

  try {
    const result = await apiRequest("/admin/orders", { auth: true });
    const orders = Array.isArray(result.orders) ? result.orders : [];

    const revenue = orders.reduce(
      (sum, order) => sum + Number(order.total_amount || 0), 0
    );
    const customers = new Set(
      orders.map(order => order.customer_email).filter(Boolean)
    );
    const pending = orders.filter(
      order => String(order.status || "").toLowerCase() === "pending"
    ).length;

    $("admin-total-orders").textContent = currency(orders.length);
    $("admin-total-revenue").textContent = `₹${currency(revenue)}`;
    $("admin-total-customers").textContent = currency(customers.size);
    $("admin-pending-orders").textContent = currency(pending);

    if (!orders.length) {
      container.innerHTML = '<p class="admin-empty">No customer orders have been placed yet.</p>';
    } else {
      container.innerHTML = orders.map(order => {
        const items = Array.isArray(order.items) ? order.items : [];
        const itemHTML = items.map(item => `
          <li>${escapeHTML(item.product_name || "Product")}
          × ${currency(item.quantity)} — ₹${currency(item.price)}</li>
        `).join("");

        const date = order.created_at
          ? new Date(order.created_at).toLocaleString("en-IN")
          : "Date unavailable";

        return `
          <article class="admin-order-card">
            <div class="admin-order-header">
              <strong>Order #${escapeHTML(order.order_id)}</strong>
              <span class="admin-order-status">${escapeHTML(order.status || "Unknown")}</span>
            </div>
            <p><strong>Customer:</strong> ${escapeHTML(order.customer_name || "Unknown")}</p>
            <p><strong>Email:</strong> ${escapeHTML(order.customer_email || "Unavailable")}</p>
            <p><strong>Date:</strong> ${escapeHTML(date)}</p>
            <p><strong>Amount:</strong> ₹${currency(order.total_amount)}</p>
            <p><strong>Products:</strong></p>
            <ul>${itemHTML || "<li>No item details available.</li>"}</ul>
          </article>
        `;
      }).join("");
    }

    message.textContent = `Dashboard updated. ${orders.length} order(s) found.`;
  } catch (error) {
    message.textContent = error.message || "Unable to load admin dashboard.";
    container.innerHTML = '<p class="admin-empty">Unable to retrieve customer orders.</p>';

    if (error.status === 403) {
      message.textContent = "Access denied. Administrator privileges are required.";
    } else if (error.status === 401) {
      message.textContent = "Your session has expired. Please sign in again.";
    }
  } finally {
    if (showLoading) setButtonLoading(button, false);
  }
}

function initializeSession() {
  try {
    currentUser = JSON.parse(localStorage.getItem("techcartUser") || "null");
  } catch {
    currentUser = null;
  }

  updateCustomerStatus(currentUser?.name);
  updateAdminAccess(currentUser);

  if (authToken && currentUser?.role === "admin") {
    loadAdminDashboard(false);
  }
}

function initializeNavigation() {
  const toggle = $("mobile-menu-button");
  const nav = $("main-nav");
  toggle.addEventListener("click", () => {
    const open = nav.classList.toggle("open");
    toggle.setAttribute("aria-expanded", String(open));
  });
  nav.querySelectorAll("a").forEach(link => link.addEventListener("click", () => {
    nav.classList.remove("open");
    toggle.setAttribute("aria-expanded", "false");
  }));
}

document.addEventListener("DOMContentLoaded", async () => {
  initializeNavigation();
  $("register-form").addEventListener("submit", registerCustomer);
  $("login-form").addEventListener("submit", loginCustomer);
  $("logout-button").addEventListener("click", logoutCustomer);
  $("orders-button").addEventListener("click", () => loadOrderHistory(true));
  $("admin-dashboard-link").addEventListener("click", () => loadAdminDashboard(false));
  $("admin-refresh-button").addEventListener("click", () => loadAdminDashboard(true));
  $("place-order-button").addEventListener("click", placeOrder);
  $("product-search").addEventListener("input", displayProducts);
  $("product-sort").addEventListener("change", displayProducts);

  $("product-list").addEventListener("click", event => {
    const button = event.target.closest("[data-add-product]");
    if (button) addToCart(Number(button.dataset.addProduct));
  });
  $("cart-items").addEventListener("click", event => {
    const quantityButton = event.target.closest("[data-quantity]");
    const removeButton = event.target.closest("[data-remove-product]");
    if (quantityButton) changeCartQuantity(Number(quantityButton.dataset.quantity), Number(quantityButton.dataset.delta));
    if (removeButton) removeFromCart(Number(removeButton.dataset.removeProduct));
  });

  initializeSession();
  await loadProducts();
  restoreCart();
  displayCart();
});
