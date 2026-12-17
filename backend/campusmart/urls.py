from django.urls import include, path, re_path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

from catalogue.urls import router as stock_router
from core.media import protected_media
from inventory.views import AdjustView

urlpatterns = [
    path("api/", include("core.urls")),
    path("api/stock/adjust/", AdjustView.as_view()),
    path("api/", include(stock_router.urls)),
    path("api/", include("sales.urls")),
    path("api/", include("reports.urls")),
    path("api/", include("expenses.urls")),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="docs"),
    re_path(r"^media/(?P<path>.+)$", protected_media, name="media"),
]
