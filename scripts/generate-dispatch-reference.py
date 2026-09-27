"""Run the read-only generator in the existing gateway and save aggregates locally."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cutoff", required=True)
    parser.add_argument("--host", required=True)
    parser.add_argument("--identity", required=True)
    parser.add_argument("--output-dir", required=True)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    sys.path.insert(0, str(root / "services/crm-gateway"))
    from dispatch_reference import period
    period(args.cutoff)
    # The model is built from the gateway's private Open Platform mirror.  Do
    # not stream generator source into the container: that old path made it
    # too easy to keep a hidden direct-CRM implementation alive.
    command = "sudo docker compose -f /opt/zhenyan-workbench/docker-compose.yml exec -T crm-gateway python /app/dispatch_reference.py --cutoff " + args.cutoff
    result = subprocess.run(["ssh", "-i",args.identity,"-o","IdentitiesOnly=yes","-o","BatchMode=yes",
                             "-o","ConnectTimeout=10",args.host,command],
                            capture_output=True,text=True,timeout=90)
    if result.returncode:
        # The remote generator only emits an exception class, never connection details.
        safe = [line for line in result.stderr.splitlines() if line.startswith("模型生成未完成")]
        raise RuntimeError(safe[-1] if safe else "网关读取失败，未写入模型")
    model = json.loads(result.stdout)
    if model.get("brand") != "ZHENYAN" or model.get("validation",{}).get("passed") is not True:
        raise ValueError("模型品牌或校验结果错误")
    folder = Path(args.output_dir)
    folder.mkdir(parents=True,exist_ok=True)
    contents = json.dumps(model,ensure_ascii=False,indent=2,allow_nan=False)
    versioned = folder/(model["modelVersion"]+".json")
    versioned.write_text(contents)
    temporary = folder/"ZHENYAN.json.tmp"
    temporary.write_text(contents)
    os.replace(temporary,folder/"ZHENYAN.json")
    print(json.dumps({"modelVersion":model["modelVersion"],"projects":len(model["projects"]),
                      "usable":sum(p["parameters"] is not None for p in model["projects"]),
                      "output":str(folder/"ZHENYAN.json")},ensure_ascii=False))


if __name__ == "__main__":
    main()
