import os
import time
from services.worker_manager import WORKER_PID_FILE, process_one_worker_tick


def run_worker():
    try:
        with open(WORKER_PID_FILE, "w", encoding="utf-8") as fh:
            fh.write(str(os.getpid()))
    except OSError:
        pass

    try:
        while True:
            result = process_one_worker_tick()
            print(f"[worker] tick result: {result}")
            time.sleep(60)
    finally:
        try:
            if os.path.isfile(WORKER_PID_FILE):
                with open(WORKER_PID_FILE, "r", encoding="utf-8") as fh:
                    if fh.read().strip() == str(os.getpid()):
                        os.remove(WORKER_PID_FILE)
        except OSError:
            pass


if __name__ == "__main__":
    run_worker()
