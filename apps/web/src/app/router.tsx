import { createBrowserRouter } from "react-router-dom";
import { ProtectedRoute } from "../components/layout/ProtectedRoute";
import { RootLayout } from "../layouts/RootLayout";
import { CartPage } from "../pages/CartPage";
import { ChatPage } from "../pages/ChatPage";
import { DiscoverPage } from "../pages/DiscoverPage";
import { HomePage } from "../pages/HomePage";
import { LoginPage } from "../pages/LoginPage";
import { NotFoundPage } from "../pages/NotFoundPage";
import { OrderDetailPage } from "../pages/OrderDetailPage";
import { OrdersPage } from "../pages/OrdersPage";
import { ProfilePage } from "../pages/ProfilePage";
import { RegisterPage } from "../pages/RegisterPage";

export const router = createBrowserRouter([
  {
    path: "/",
    element: <RootLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: "login", element: <LoginPage /> },
      { path: "register", element: <RegisterPage /> },
      {
        element: <ProtectedRoute />,
        children: [
          { path: "chat", element: <ChatPage /> },
          { path: "discover", element: <DiscoverPage /> },
          { path: "cart", element: <CartPage /> },
          { path: "orders", element: <OrdersPage /> },
          { path: "orders/:orderId", element: <OrderDetailPage /> },
          { path: "profile", element: <ProfilePage /> },
        ],
      },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);
