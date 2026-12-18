import React from "react";
import { Navigate, Outlet } from "react-router-dom";

const getHomeRouteByRole = (roleName) => {
  switch (roleName) {
    case "HR":
      return "/hr/dashboard";
    case "CHRO":
    case "Admin":
      return "/chro/dashboard";
    case "Head":
      return "/head/dashboard";
    case "Employee":
      return "/employee/dashboard";
    default:
      return "/";
  }
};

const ProtectedRoute = ({ allowedRoles = [] }) => {
  const token = localStorage.getItem("token");
  let currentUser = null;

  try {
    const raw = localStorage.getItem("currentUser");
    currentUser = raw ? JSON.parse(raw) : null;
  } catch {
    currentUser = null;
  }

  if (!token || !currentUser || !currentUser.role_name) {
    return <Navigate to="/" replace />;
  }

  if (
    allowedRoles.length > 0 &&
    !allowedRoles.includes(currentUser.role_name)
  ) {
    return <Navigate to={getHomeRouteByRole(currentUser.role_name)} replace />;
  }

  return <Outlet />;
};

export default ProtectedRoute;
