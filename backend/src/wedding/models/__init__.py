"""Table models. Importing this package registers every table on `SQLModel.metadata`."""

from wedding.models.guest import Guest
from wedding.models.household import Household

__all__ = ["Guest", "Household"]
