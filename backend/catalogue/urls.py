from rest_framework.routers import DefaultRouter

from catalogue import views as catalogue
from inventory import views as inventory
from purchasing import views as purchasing

router = DefaultRouter()
router.register("categories", catalogue.CategoryViewSet, basename="category")
router.register("units", catalogue.UnitViewSet, basename="unit")
router.register("products", catalogue.ProductViewSet, basename="product")
router.register("stock/movements", inventory.MovementViewSet, basename="movement")
router.register("stock/production", inventory.ProductionViewSet, basename="production")
router.register("stock/counts", inventory.CountViewSet, basename="stock-count")
router.register("stock/transfers", inventory.TransferViewSet, basename="transfer")
router.register("suppliers", purchasing.SupplierViewSet, basename="supplier")
router.register("purchases", purchasing.PurchaseViewSet, basename="purchase")
router.register("supplier-payments", purchasing.SupplierPaymentViewSet, basename="supplier-payment")
router.register("supplier-returns", purchasing.SupplierReturnViewSet, basename="supplier-return")
