from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("outlets", views.OutletViewSet, basename="outlet")
router.register("terminals", views.TerminalViewSet, basename="terminal")
router.register("users", views.UserViewSet, basename="user")
router.register("audit-log", views.AuditLogViewSet, basename="audit-log")
router.register("notifications", views.NotificationViewSet, basename="notification")
router.register("account-requests", views.AccountRequestViewSet, basename="account-request")

urlpatterns = [
    path("health/", views.health, name="health"),
    path("auth/csrf/", views.CsrfView.as_view()),
    path("auth/login/", views.LoginView.as_view()),
    path("auth/logout/", views.LogoutView.as_view()),
    path("auth/register/", views.RegisterView.as_view()),
    path("auth/me/", views.MeView.as_view()),
    path("auth/me/pin/", views.SetPinView.as_view()),
    path("auth/me/password/", views.ChangePasswordView.as_view()),
    path("auth/approvers/", views.ApproversView.as_view()),
    path("settings/", views.SettingsView.as_view()),
    path("settings/logo/", views.LogoUploadView.as_view()),
    path("", include(router.urls)),
]
