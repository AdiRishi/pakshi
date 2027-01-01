import os
import sys

from pyiceberg.catalog.rest import RestCatalog
from pyiceberg.expressions import EqualTo, LessThan


def prune(table, before, retired):
    condition = EqualTo("site", retired) if retired else LessThan("local_day", before)
    table.delete(condition)
    table.refresh()
    if table.scan(row_filter=condition, selected_fields=("local_day",), limit=1).to_arrow().num_rows:
        raise RuntimeError("Matching rows remain. Wait for pending writes and repeat.")


if __name__ == "__main__":
    account, bucket, before, retired = sys.argv[1:]
    catalog = RestCatalog(
        name="pakshi",
        warehouse=f"{account}_{bucket}",
        uri=f"https://catalog.cloudflarestorage.com/{account}/{bucket}",
        token=os.environ["PAKSHI_BASIN_MAINTENANCE_TOKEN"],
    )
    prune(catalog.load_table(("default", "visits")), before, retired)
