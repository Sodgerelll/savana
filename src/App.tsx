import { Suspense, useEffect } from "react";
import { lazyWithReload } from "./lib/chunkReload";
import { BrowserRouter as Router, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { CartProvider } from "./context/CartContext";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { StorefrontProvider } from "./context/StorefrontContext";
import { LanguageProvider } from "./context/LanguageContext";
import { useStorefront } from "./context/StorefrontContext";
import "./App.css";
import ProtectedRoute from "./components/ProtectedRoute";
import { ErrorBoundary } from "./components/ErrorBoundary";
import Header from "./components/Header";
import Footer from "./components/Footer";
import CartDrawer from "./components/CartDrawer";
import PwaInstallPrompt from "./components/PwaInstallPrompt";
import CustomCursor from "./components/CustomCursor";
import ChatWidget from "./components/chat/ChatWidget";
import { getPageBannerNavigationItem, getRenderableSettings } from "./lib/storefrontHelpers";

const Home = lazyWithReload(() => import("./pages/Home"));
const Collections = lazyWithReload(() => import("./pages/Collections"));
const ProductDetail = lazyWithReload(() => import("./pages/ProductDetail"));
const About = lazyWithReload(() => import("./pages/About"));
const Contact = lazyWithReload(() => import("./pages/Contact"));
const Journal = lazyWithReload(() => import("./pages/Journal"));
const Login = lazyWithReload(() => import("./pages/Login"));
const Account = lazyWithReload(() => import("./pages/Account"));
const Checkout = lazyWithReload(() => import("./pages/Checkout"));
const Partnerships = lazyWithReload(() => import("./pages/Partnerships"));
const Legal = lazyWithReload(() => import("./pages/Legal"));
const CustomerListPage = lazyWithReload(() => import("./pages/admin/CustomerListPage"));
const CustomerProfilePage = lazyWithReload(() => import("./pages/admin/CustomerProfilePage"));

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function AppShell() {
  const { pathname } = useLocation();
  const { settings } = useStorefront();
  const { user, isPrivilegedUser } = useAuth();
  const isAdminPath = pathname.startsWith("/account") || pathname.startsWith("/admin");
  const hideHeader = isAdminPath && isPrivilegedUser;
  const hideFooter = (isAdminPath && isPrivilegedUser) || pathname === "/checkout";
  const visibleSettings = getRenderableSettings(settings);
  const pageBanner = getPageBannerNavigationItem(visibleSettings.navigationItems, pathname);
  const hasHeroHeaderOffset = pathname === "/" || Boolean(pageBanner?.pageBannerImage.trim());
  const mainClasses = [
    "app-main",
    hideHeader ? "no-header" : "",
    !hideHeader && hasHeroHeaderOffset ? "home-header-offset" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      {!(isAdminPath && user) && <CustomCursor />}
      <ScrollToTop />
      {!hideHeader && <Header />}
      <main className={mainClasses}>
        <Suspense fallback={<div className="app-route-loading" aria-live="polite" />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/collections" element={<Collections />} />
            <Route path="/collections/:slug" element={<Collections />} />
            <Route path="/product/:id" element={<ProductDetail />} />
            <Route path="/about" element={<About />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="/partnerships" element={<Partnerships />} />
            <Route path="/find-us" element={<Navigate to="/contact" replace />} />
            {/* Meta requires a reachable privacy policy before it will approve the
                chat app, and the footer has linked to both of these all along. */}
            <Route path="/privacy" element={<Legal document="privacy" />} />
            <Route path="/terms" element={<Legal document="terms" />} />
            <Route path="/journal" element={<Journal />} />
            <Route path="/login" element={<Login />} />
            <Route path="/checkout" element={<Checkout />} />
            <Route
              path="/account"
              element={
                <ProtectedRoute>
                  <Account />
                </ProtectedRoute>
              }
            />
            <Route
              path="/account/:section"
              element={
                <ProtectedRoute>
                  <Account />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/customers"
              element={
                <ProtectedRoute>
                  <CustomerListPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/customers/:id"
              element={
                <ProtectedRoute>
                  <CustomerProfilePage />
                </ProtectedRoute>
              }
            />
          </Routes>
        </Suspense>
      </main>
      {!hideFooter && <Footer />}
      <CartDrawer />
      {/* Storefront only: the admin has its own test chat, and the widget would
          sit on top of the admin UI. */}
      {!isAdminPath && <ChatWidget />}
      <PwaInstallPrompt />
    </>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <Router>
        <LanguageProvider>
          <AuthProvider>
            <StorefrontProvider>
              <CartProvider>
                <ErrorBoundary>
                  <AppShell />
                </ErrorBoundary>
              </CartProvider>
            </StorefrontProvider>
          </AuthProvider>
        </LanguageProvider>
      </Router>
    </ErrorBoundary>
  );
}

export default App;
