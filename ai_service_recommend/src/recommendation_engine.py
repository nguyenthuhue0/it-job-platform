"""
Recommendation Engine - Core recommendation logic
Hybrid approach: Content-Based + Collaborative Filtering
"""
import numpy as np
import pandas as pd
from datetime import datetime, timedelta
from bson import ObjectId
import logging
from .model_trainer import ModelTrainer, CollaborativeFilteringModel
from .feature_engineering import FeatureEngineer
from .database import get_database
from .utils import (
    extract_skills_from_candidate,
    extract_skills_from_job,
    calculate_experience_match,
    calculate_salary_match,
    calculate_location_match,
    calculate_education_match,
    jaccard_similarity,
    cosine_similarity,
    get_timestamp,
    normalize_text
)
from config import get_config

# Words of a job title that say nothing about the field of work
GENERIC_TITLE_WORDS = {'developer', 'engineer', 'senior', 'junior', 'middle', 'lead', 'intern', 'thc', 'tp', 'sinh', 'nhn', 'vin', 'chuyn', 'k', 's', 'and', 'the', 'of'}

logger = logging.getLogger(__name__)

 
class RecommendationEngine:
    """Main recommendation engine"""
    
    def __init__(self, config=None):
        if config is None:
            config = get_config()
        self.config = config
        self.db = get_database()
        self.db.connect()
        
        # Models
        self.content_model = ModelTrainer(model_type='random_forest', config=config)
        self.cf_model = CollaborativeFilteringModel(config=config)
        self.feature_engineer = FeatureEngineer()
        
        # Load trained models
        self._load_models()
    
    def _load_models(self):
        """Load pre-trained models"""
        try:
            self.content_model.load_model()
            logger.info("Content-based model loaded successfully")
        except Exception as e:
            logger.warning(f"Failed to load content-based model: {e}")
        
        try:
            self.cf_model.load_model()
            logger.info("Collaborative filtering model loaded successfully")
        except Exception as e:
            logger.warning(f"Failed to load CF model: {e}")
    
    def recommend_jobs_for_candidate(self, candidate_id, limit=20, filters=None):
        """
        Recommend jobs for a candidate
        
        Args:
            candidate_id: Candidate ID
            limit: Number of recommendations
            filters: Additional filters (location, job_type, etc.)
        
        Returns:
            List of recommended jobs with scores
        """
        logger.info(f"Generating job recommendations for candidate {candidate_id}")

        if self.config.CACHE_ENABLED and self.config.RECOMMEND_CACHE_TTL > 0:
            has_filters = bool(filters) and any(v not in [None, "", []] for v in filters.values())
            if not has_filters:
                cached = self._get_cached_job_recommendations(candidate_id, limit)
                if cached is not None:
                    logger.info(f"Returning cached recommendations for candidate {candidate_id}")
                    return cached
        
        # Get candidate data - try candidates collection first, then users collection
        candidate = self.db.get_collection('candidates').find_one({'_id': ObjectId(candidate_id)})
        
        # If not found in candidates, try to find user_id in candidates collection
        if not candidate:
            candidate = self.db.get_collection('candidates').find_one({'user_id': ObjectId(candidate_id)})
        
        # If still not found, check if user exists (newly created user without profile)
        if not candidate:
            user = self.db.get_collection('users').find_one({'_id': ObjectId(candidate_id)})
            if not user:
                logger.error(f"Candidate {candidate_id} not found in candidates or users collection")
                return []
            
            # User exists but no candidate profile yet - return generic popular jobs
            logger.warning(f"User {candidate_id} exists but has no candidate profile. Returning popular jobs.")
            return self._get_popular_jobs(limit, filters)
        
        # Check if candidate has minimal profile data
        if not self._has_sufficient_profile(candidate):
            logger.warning(f"Candidate {candidate_id} has insufficient profile data. Returning popular jobs.")
            return self._get_popular_jobs(limit, filters)
        
        job_query = self._build_job_query(filters)
        jobs = self.db.get_jobs(query=job_query)
        
        if not jobs:
            logger.warning("No active jobs found")
            return []
        
        logger.info(f"Evaluating {len(jobs)} jobs...")
        
        # Score all jobs
        recommendations = []
        scored_jobs = []
        for job in jobs:
            try:
                score_data = self._score_candidate_job_match(candidate, job)
                scored_jobs.append({
                    'job': job,
                    'score': score_data['score'],
                    'confidence': score_data['confidence'],
                    'reasons': score_data['reasons']
                })
                if score_data['score'] >= self.config.MIN_CONFIDENCE_SCORE:
                    recommendations.append(scored_jobs[-1])
            except Exception as e:
                logger.error(f"Error scoring job {job['_id']}: {e}")
                continue
        
        # Sort by score
        recommendations.sort(key=lambda x: x['score'], reverse=True)
        scored_jobs.sort(key=lambda x: x['score'], reverse=True)
        
        # If nothing meets threshold, return top scored jobs
        if not recommendations and scored_jobs:
            logger.info("No recommendations met threshold; returning top scored jobs")
            recommendations = scored_jobs[:limit]
        
        # Limit results
        recommendations = recommendations[:limit]
        
        # Save recommendations to database
        self._save_recommendations(
            requester_id=candidate_id,
            requester_type='candidate',
            recommendation_type='job_for_candidate',
            recommendations=recommendations
        )
        
        logger.info(f"Generated {len(recommendations)} recommendations")
        
        return recommendations

    def _get_cached_job_recommendations(self, candidate_id, limit):
        try:
            cutoff = datetime.utcnow() - timedelta(seconds=self.config.RECOMMEND_CACHE_TTL)
            recs = self.db.get_collection('airecommendations').find(
                {
                    'requester_id': ObjectId(candidate_id),
                    'requester_type': 'candidate',
                    'recommendation_type': 'job_for_candidate',
                    'created_at': {'$gte': cutoff}
                }
            ).sort([('created_at', -1), ('score', -1)]).limit(limit)
            recs = list(recs)
        except Exception as exc:
            logger.warning(f"Failed to load cached recommendations: {exc}")
            return None

        if not recs:
            return None

        job_ids = [rec.get('recommended_entity_id') for rec in recs if rec.get('recommended_entity_id')]
        if not job_ids:
            return None

        jobs = self.db.get_collection('jobs').find({'_id': {'$in': job_ids}})
        job_map = {str(job['_id']): job for job in jobs}

        out = []
        for rec in recs:
            job = job_map.get(str(rec.get('recommended_entity_id')))
            if not job:
                continue
            out.append({
                'job': job,
                'score': rec.get('score', 0),
                'confidence': rec.get('confidence', 0),
                'reasons': rec.get('reasons', [])
            })

        # Saved one by one, so created_at order is not the ranking
        out.sort(key=lambda r: r['score'] or 0, reverse=True)
        return out[:limit]
    
    def recommend_candidates_for_job(self, job_id, limit=50):
        """
        Recommend candidates for a job posting
        
        Args:
            job_id: Job ID
            limit: Number of recommendations
        
        Returns:
            List of recommended candidates with scores
        """
        logger.info(f"Generating candidate recommendations for job {job_id}")
        
        # Get job data
        job = self.db.get_collection('jobs').find_one({'_id': ObjectId(job_id)})
        if not job:
            logger.error(f"Job {job_id} not found")
            return []
        
        # Get candidates who are seeking jobs
        candidates = self.db.get_candidates(query={'job_status': 'seeking'})
        
        if not candidates:
            logger.warning("No seeking candidates found")
            return []
        
        logger.info(f"Evaluating {len(candidates)} candidates...")
        
        # Score all candidates
        recommendations = []
        for candidate in candidates:
            try:
                score_data = self._score_candidate_job_match(candidate, job)
                
                if score_data['score'] >= self.config.MIN_CONFIDENCE_SCORE:
                    recommendations.append({
                        'candidate': candidate,
                        'score': score_data['score'],
                        'confidence': score_data['confidence'],
                        'reasons': score_data['reasons']
                    })
            except Exception as e:
                logger.error(f"Error scoring candidate {candidate['_id']}: {e}")
                continue
        
        # Sort by score
        recommendations.sort(key=lambda x: x['score'], reverse=True)
        
        # Limit results
        recommendations = recommendations[:limit]
        
        logger.info(f"Generated {len(recommendations)} candidate recommendations")
        
        return recommendations
    
    def _score_candidate_job_match(self, candidate, job):
        """
        Match score (0-1) between a candidate and a job.

        Every factor is only counted when both sides have the data it needs, and the
        result is the weighted average of the counted factors. A factor with no data is
        left out instead of being filled with a fixed "neutral" value, so two different
        jobs can no longer end up with the same score just because data is missing.
        """
        weights = self.config.FEATURE_WEIGHTS
        scores = {}
        used = {}
        reasons = []

        def add(factor, score, weight, text=None):
            scores[factor] = float(score)
            used[factor] = float(weight)
            if text:
                reasons.append({'factor': factor, 'weight': float(weight), 'score': float(score), 'description': text})

        # 1. Skills: share of the job's skills the candidate has
        candidate_skills = set(extract_skills_from_candidate(candidate))
        job_skills = set(extract_skills_from_job(job))
        if job_skills and candidate_skills:
            hit = candidate_skills & job_skills
            cover = len(hit) / len(job_skills)
            add('skills_match', cover, weights['skill'],
                f"Có {len(hit)}/{len(job_skills)} kỹ năng tuyển dụng yêu cầu" if hit else None)
        elif job_skills:
            # No skill list yet: look for the job's skills and job title in the bio of the profile.
            # Nothing to go on counts as no match, so an empty profile cannot look like a strong fit.
            words = set(normalize_text(' '.join(str(candidate.get(k) or '') for k in ('bio', 'headline', 'current_position', 'desired_position'))).split())
            hit = {sk for sk in job_skills if sk in words}
            cover = len(hit) / len(job_skills)
            title_words = set(normalize_text(job.get('title') or '').split()) - GENERIC_TITLE_WORDS
            title_hit = bool(title_words & words)
            score = max(cover, 0.6 if title_hit else 0.0)
            text = (f"Hồ sơ nhắc tới {len(hit)}/{len(job_skills)} kỹ năng yêu cầu" if hit
                    else 'Hồ sơ đúng lĩnh vực của vị trí' if title_hit else None)
            add('skills_match', score, weights['skill'], text)

        # 2. Experience
        candidate_exp = candidate.get('experience_years')
        job_exp = job.get('experience_required') if isinstance(job.get('experience_required'), dict) else None
        if candidate_exp is not None and job_exp and job_exp.get('min') is not None:
            exp = calculate_experience_match(candidate_exp, job_exp.get('min'), job_exp.get('max'))
            add('experience_match', exp, weights['experience'],
                f"Kinh nghiệm {candidate_exp} năm đáp ứng yêu cầu" if exp >= 0.8 else None)

        # 3. Education
        candidate_edu = candidate.get('education_level')
        job_edu = job.get('education_required')
        if candidate_edu and job_edu:
            edu = calculate_education_match(candidate_edu, job_edu)
            add('education_match', edu, weights['education'], 'Đáp ứng yêu cầu học vấn' if edu >= 0.8 else None)

        # 4. Location: own city or a preferred city; remote jobs fit everyone
        job_location = job.get('location') if isinstance(job.get('location'), dict) else {}
        job_city = (job_location.get('city') or '').strip().lower()
        prefs = candidate.get('job_preferences') or {}
        cities = {c.strip().lower() for c in ([candidate.get('city')] + list(prefs.get('preferred_locations') or [])) if isinstance(c, str) and c.strip()}
        if (job.get('work_location') or '').lower() == 'remote':
            add('location_match', 1.0, weights['location'], 'Làm việc từ xa')
        elif job_city and cities:
            loc = 1.0 if job_city in cities else 0.3
            add('location_match', loc, weights['location'], f"Cùng khu vực {job_location.get('city')}" if loc == 1.0 else None)

        # 5. Salary
        candidate_salary = candidate.get('salary_expectation') or {}
        job_salary_min = job.get('salary_min') or 0
        if isinstance(candidate_salary, dict) and (candidate_salary.get('min') or 0) > 0 and job_salary_min > 0:
            sal = calculate_salary_match(candidate_salary, job_salary_min, job.get('salary_max') or 0)
            add('salary_match', sal, weights['salary'], 'Mức lương phù hợp mong muốn' if sal >= 0.7 else None)

        # 6. Job type preference
        preferred_types = prefs.get('preferred_job_types') or []
        if preferred_types and job.get('job_type'):
            jt = 1.0 if job.get('job_type') in preferred_types else 0.3
            add('job_type_match', jt, weights.get('job_type', 0.05), 'Đúng loại hình công việc mong muốn' if jt == 1.0 else None)

        # 7. ML model, only when it really predicted something
        if self.content_model.model is not None:
            try:
                features = self.content_model.data_pipeline._extract_features(candidate, job)
                df = pd.DataFrame([features])
                df, feature_columns = self.content_model.data_pipeline.preprocess_features(df, verbose=False)
                if not df.empty and len(feature_columns) > 0:
                    proba = self.content_model.predict_proba(df[feature_columns].values)
                    if proba is not None and len(proba) > 0:
                        add('ml_prediction', proba[0], 0.15)
            except Exception as e:
                logger.warning(f"ML prediction failed: {e}")

        # 8. Collaborative filtering, only when the candidate has history in the model
        if self.cf_model.user_factors is not None:
            try:
                job_id = str(job['_id'])
                cf_predictions = self.cf_model.predict(str(candidate['_id']), [job_id])
                if job_id in cf_predictions:
                    add('cf_prediction', min(max(cf_predictions[job_id] / 5.0, 0.0), 1.0), 0.1)
            except Exception as e:
                logger.debug(f"CF prediction failed: {e}")

        total = sum(used.values())
        final_score = sum(scores[f] * w for f, w in used.items()) / total if total else 0.0
        final_score = min(max(final_score, 0.0), 1.0)

        return {
            'score': final_score,
            'confidence': self._calculate_confidence(candidate, job, scores),
            'reasons': reasons,
            'detailed_scores': scores
        }

    def _calculate_confidence(self, candidate, job, scores):
        """Calculate confidence score based on data completeness"""
        confidence_factors = []
        
        # Candidate profile completeness
        has_skills = len(extract_skills_from_candidate(candidate)) > 0
        has_experience = candidate.get('experience_years') is not None
        has_education = candidate.get('education_level') is not None
        has_cv = candidate.get('cv_url') is not None
        
        profile_completeness = sum([has_skills, has_experience, has_education, has_cv]) / 4
        confidence_factors.append(profile_completeness)
        
        # Job posting completeness
        has_job_skills = len(extract_skills_from_job(job)) > 0
        has_job_exp_req = 'experience_required' in job
        has_salary = job.get('salary_min') is not None
        
        job_completeness = sum([has_job_skills, has_job_exp_req, has_salary]) / 3
        confidence_factors.append(job_completeness)
        
        # Score consistency (low variance = high confidence)
        score_values = list(scores.values())
        if len(score_values) > 1:
            score_variance = np.var(score_values)
            consistency = 1.0 - min(score_variance, 1.0)
            confidence_factors.append(consistency)
        
        # Average confidence
        confidence = np.mean(confidence_factors)
        
        return confidence
    
    def _save_recommendations(self, requester_id, requester_type, recommendation_type, recommendations):
        """Save recommendations to database"""
        try:
            for rec in recommendations:
                entity_key = 'job' if 'job' in rec else 'candidate'
                entity = rec[entity_key]
                
                recommendation_doc = {
                    'requester_id': ObjectId(requester_id),
                    'requester_type': requester_type,
                    'recommendation_type': recommendation_type,
                    'recommended_entity_id': entity['_id'],
                    'recommended_entity_type': 'Job' if entity_key == 'job' else 'Candidate',
                    'score': rec['score'],
                    'confidence': rec['confidence'],
                    'algorithm_version': self.config.MODEL_VERSION,
                    'reasons': rec['reasons'],
                    'is_viewed': False,
                    'is_clicked': False,
                    'is_applied': False,
                    'created_at': get_timestamp(),
                    'updated_at': get_timestamp()
                }
                
                self.db.save_ai_recommendation(recommendation_doc)
            
            logger.info(f"Saved {len(recommendations)} recommendations to database")
        except Exception as e:
            logger.error(f"Failed to save recommendations: {e}")
    
    def update_recommendation_feedback(self, recommendation_id, feedback_data):
        """Update recommendation with user feedback"""
        try:
            update_data = {
                'updated_at': get_timestamp()
            }
            
            if 'is_viewed' in feedback_data:
                update_data['is_viewed'] = feedback_data['is_viewed']
                update_data['viewed_at'] = get_timestamp()
            
            if 'is_clicked' in feedback_data:
                update_data['is_clicked'] = feedback_data['is_clicked']
                update_data['clicked_at'] = get_timestamp()
            
            if 'is_applied' in feedback_data:
                update_data['is_applied'] = feedback_data['is_applied']
                update_data['applied_at'] = get_timestamp()
            
            self.db.update_recommendation(ObjectId(recommendation_id), update_data)
            logger.info(f"Updated recommendation {recommendation_id} with feedback")
            
            return True
        except Exception as e:
            logger.error(f"Failed to update recommendation feedback: {e}")
            return False
    
    def get_similar_jobs(self, job_id, limit=5):
        """
        Get similar jobs based on job features
        
        Args:
            job_id: Job ID to find similar jobs for
            limit: Number of similar jobs to return
        
        Returns:
            List of similar jobs with similarity scores
        """
        logger.info(f"Finding similar jobs for job {job_id}")
        
        # Get target job
        target_job = self.db.get_collection('jobs').find_one({'_id': ObjectId(job_id)})
        if not target_job:
            logger.error(f"Job {job_id} not found")
            return []
        
        # Get active jobs (exclude target job)
        jobs = self.db.get_jobs(query={
            '_id': {'$ne': ObjectId(job_id)},
            'is_active': True,
            'status': 'approved'
        })
        
        if not jobs:
            logger.warning("No active jobs found for similarity comparison")
            return []
        
        # Calculate similarity for each job
        similar_jobs = []
        target_skills = set(extract_skills_from_job(target_job))
        target_category = target_job.get('categories', [])
        target_location = target_job.get('location', {}).get('city', '')
        target_job_type = target_job.get('job_type', '')
        target_seniority = target_job.get('seniority_level', '')
        
        for job in jobs:
            try:
                similarity_score = 0.0
                
                # Skills similarity (40% weight)
                job_skills = set(extract_skills_from_job(job))
                skills_similarity = jaccard_similarity(target_skills, job_skills)
                similarity_score += skills_similarity * 0.4
                
                # Category similarity (30% weight)
                job_category = job.get('categories', [])
                if target_category and job_category:
                    # Check if any category matches
                    category_match = bool(set(target_category) & set(job_category))
                    similarity_score += (1.0 if category_match else 0.0) * 0.3
                
                # Location similarity (15% weight)
                job_location = job.get('location', {}).get('city', '')
                if target_location and job_location:
                    location_match = target_location.lower() == job_location.lower()
                    similarity_score += (1.0 if location_match else 0.0) * 0.15
                
                # Job type similarity (10% weight)
                job_type_match = target_job_type == job.get('job_type', '')
                similarity_score += (1.0 if job_type_match else 0.0) * 0.1
                
                # Seniority level similarity (5% weight)
                seniority_match = target_seniority == job.get('seniority_level', '')
                similarity_score += (1.0 if seniority_match else 0.0) * 0.05
                
                if similarity_score > 0.2:  # Threshold for similarity
                    similar_jobs.append({
                        '_id': str(job['_id']),
                        'job_id': str(job['_id']),
                        'title': job.get('title'),
                        'company_name': job.get('recruiter_id', {}).get('company_name') if isinstance(job.get('recruiter_id'), dict) else None,
                        'location': job.get('location', {}).get('city'),
                        'job_type': job.get('job_type'),
                        'salary_min': job.get('salary_min'),
                        'salary_max': job.get('salary_max'),
                        'created_at': job.get('created_at'),
                        'similarity_score': similarity_score
                    })
            except Exception as e:
                logger.error(f"Error calculating similarity for job {job['_id']}: {e}")
                continue
        
        # Sort by similarity score
        similar_jobs.sort(key=lambda x: x['similarity_score'], reverse=True)
        
        # Limit results
        similar_jobs = similar_jobs[:limit]
        
        logger.info(f"Found {len(similar_jobs)} similar jobs")
        
        return similar_jobs
    
    def _has_sufficient_profile(self, candidate):
        """
        Check if candidate has sufficient profile data for personalized recommendations
        
        Args:
            candidate: Candidate document
        
        Returns:
            Boolean indicating if profile has enough data
        """
        # Check for skills
        skills = candidate.get('skills', [])
        if skills and len(skills) > 0:
            return True

        skills_detailed = candidate.get('skills_detailed', [])
        if skills_detailed and len(skills_detailed) > 0:
            return True
        
        # Check for experience
        experience = candidate.get('experience', [])
        if experience and len(experience) > 0:
            return True
        
        # Check for education
        education = candidate.get('education', [])
        if education and len(education) > 0:
            return True
        
        # Basic profile fields are enough to compare with a job
        salary = candidate.get('salary_expectation') or {}
        if candidate.get('experience_years') is not None or candidate.get('city') or candidate.get('education_level') \
                or candidate.get('bio') or (isinstance(salary, dict) and salary.get('min')):
            return True

        # Check for job preferences
        job_preferences = candidate.get('job_preferences', {})
        if job_preferences and (
            job_preferences.get('preferred_job_types') or 
            job_preferences.get('preferred_locations') or
            job_preferences.get('preferred_categories')
        ):
            return True
        
        return False
    
    def _get_popular_jobs(self, limit=20, filters=None):
        """
        Get popular/recent jobs for users with incomplete profiles
        
        Args:
            limit: Number of jobs to return
            filters: Additional filters (location, job_type, etc.)
        
        Returns:
            List of recommended jobs with default scores
        """
        logger.info("Getting popular jobs for user with incomplete profile")
        
        job_query = self._build_job_query(filters)
        
        # Get jobs sorted by creation date (newest first)
        collection = self.db.get_collection('jobs')
        jobs = list(collection.find(job_query).sort('created_at', -1).limit(limit))
        
        if not jobs:
            logger.warning("No active jobs found for popular jobs")
            return []
        
        # Format as recommendations with default score
        recommendations = []
        for job in jobs:
            recommendations.append({
                'job': job,
                'score': 0.0,  # Not scored: the profile has nothing to compare with
                'confidence': 0.0,
                'personalized': False,
                'reasons': ['Công việc mới đăng tuyển', 'Cập nhật hồ sơ (kỹ năng, kinh nghiệm) để nhận điểm phù hợp']
            })
        
        logger.info(f"Returned {len(recommendations)} popular jobs")
        
        return recommendations

    def _build_job_query(self, filters=None):
        clauses = [
            {'$or': [{'is_active': True}, {'is_active': {'$exists': False}}]},
            {'$or': [{'status': 'approved'}, {'status': 'active'}, {'status': {'$exists': False}}]}
        ]

        if filters:
            if filters.get('location'):
                clauses.append({'location.city': filters['location']})
            if filters.get('job_type'):
                clauses.append({'job_type': filters['job_type']})
            if filters.get('salary_min'):
                clauses.append({'salary_min': {'$gte': filters['salary_min']}})

        return {'$and': clauses}
