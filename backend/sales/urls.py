from django.urls import path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("shifts", views.ShiftViewSet, basename="shift")
router.register("sales", views.SaleViewSet, basename="sale")
router.register("held-carts", views.HeldCartViewSet, basename="held-cart")
router.register("customers", views.CustomerViewSet, basename="customer")
router.register("sync-issues", views.SyncIssueViewSet, basename="sync-issue")

urlpatterns = [
    path("pos/terminals/", views.POSTerminalsView.as_view()),
    path("pos/bootstrap/", views.POSBootstrapView.as_view()),
    path("pos/catalogue/", views.POSCatalogueView.as_view()),
    *router.urls,
]
