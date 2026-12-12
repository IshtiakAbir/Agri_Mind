import sys,json,joblib,numpy as np,pandas as pd
from pathlib import Path

def predict(payload,model_path):
    a=joblib.load(model_path)  # trusted exported artifact only
    raw=a['raw_features']
    missing=[k for k in a['required_features'] if payload.get(k) is None]
    if missing: return {'status':'insufficient_data','missingFields':missing}
    if payload['chicken_type'] not in ['Broiler','Sonali','Desi','Cock','Layer']: raise ValueError('Unsupported chicken type')
    if payload['flock_size']<=0 or not 0<=payload['humidity_percent']<=100: raise ValueError('Invalid flock size or humidity')
    if not 0<=payload['mortality_last_24h']<=payload['mortality_recent_3days_count']<=payload['mortality_last_7_days']: raise ValueError('Inconsistent mortality windows')
    if payload['disease_symptoms'] not in [0,1]: raise ValueError('Invalid symptoms flag')
    if payload.get('vaccination_status') not in [None,'Complete','Partial','Not started']: raise ValueError('Invalid vaccination status')
    def make_features(frame):
        x=frame.reindex(columns=raw).copy()
        for col in raw:
            if col not in ['chicken_type','vaccination_status']:
                x[col]=pd.to_numeric(x[col],errors='raise')
        for col in ['chicken_type','vaccination_status']:
            x[col]=x[col].where(x[col].notna(),np.nan)
        x['temperature_change']=x.temperature_c-x.mean_temperature_3days_c
        x['water_feed_ratio']=x.water_intake_per_bird_ml/x.feed_intake_per_bird_g.clip(lower=1)
        for suffix,col in [('24h','mortality_last_24h'),('3days','mortality_recent_3days_count'),('7days','mortality_last_7_days')]:
            x['mortality_rate_'+suffix]=100*x[col]/x.flock_size
        return x
    x=make_features(pd.DataFrame([payload]))[a['feature_columns']]
    if not np.isfinite(x[a['required_features']].select_dtypes(include='number').to_numpy()).all(): raise ValueError('Nonfinite required input')
    p=a['pipeline']; enc=a['label_encoder']; labels=enc.inverse_transform(p.classes_.astype(int)); probabilities=p.predict_proba(x)[0]; risk=enc.inverse_transform(p.predict(x).astype(int).ravel())[0]
    return {'status':'ready','riskLevel':risk,'classProbabilities':dict(zip(labels,map(float,probabilities))),'forecastDays':7,'experimental':True,'realWorldValidated':False}

if __name__=='__main__':
    print(json.dumps(predict(json.load(sys.stdin),sys.argv[1] if len(sys.argv)>1 else Path(__file__).with_name('poultry_mortality_v4_model.joblib'))))
